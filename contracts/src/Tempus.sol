// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import {ERC721Holder} from "@openzeppelin/contracts/token/ERC721/utils/ERC721Holder.sol";
import {ERC1155Holder} from "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Layaway for anything on chain, seller to buyer.
/// A seller lists a token, an NFT or a multi-edition NFT at a price, in ETH or an allowed token (USDG). The item moves
/// into this contract and stays here while it is on hold. A buyer reserves it with a deposit and pays the rest whenever
/// they like before the deadline. The last payment sends the item to the buyer and the money to the seller.
/// If the buyer walks away, or the deadline passes, the buyer gets back everything they paid except the deposit, the
/// seller keeps the deposit and gets the item back.
/// @dev Nobody, including the owner, can move an item on hold or money paid toward it. The owner can only pause new
/// listings, set the fee (at most 3%) and where fees go, and allow payment tokens.
contract Tempus is ReentrancyGuard, ERC721Holder, ERC1155Holder {
    using SafeERC20 for IERC20;

    address public constant LEAKED = 0xF73dF072aC0c1Cbab5f76Ba0588d47B406d14fa8;
    uint256 internal constant BPS = 10_000;

    enum Kind {
        ERC20,
        ERC721,
        ERC1155
    }

    enum State {
        None,
        Open, // listed, waiting for a buyer
        Held, // reserved by a buyer, being paid off
        Done, // paid off: the buyer has it
        Closed // delisted, or returned to the seller after a buyer walked away
    }

    struct Listing {
        address seller;
        Kind kind;
        address asset;
        uint256 id; // NFT id (unused for ERC20)
        uint256 amount; // ERC20 / ERC1155 amount (1 for ERC721)
        address payToken; // address(0) = ETH
        uint256 price;
        uint16 depositBps;
        uint32 term; // seconds the buyer has, from reserving
        State state;
        // the hold, once reserved
        address buyer;
        uint256 paid; // everything the buyer has paid, deposit included
        uint64 deadline;
    }

    Listing[] internal listings;

    address public owner;
    address public pendingOwner;
    address public feeSink; // where fees go (the stakers)
    uint16 public feeBps = 200;
    bool public paused;
    mapping(address => bool) public payable_; // payment tokens allowed besides ETH
    mapping(address => uint256) public fees; // fees waiting to be swept, per payment token
    mapping(address => mapping(address => uint256)) public owed; // payments that could not be pushed: token => who => amount

    event Listed(uint256 indexed listing, address indexed seller, Kind kind, address asset, uint256 id, uint256 amount, address payToken, uint256 price, uint16 depositBps, uint32 term);
    event Delisted(uint256 indexed listing);
    event Reserved(uint256 indexed listing, address indexed buyer, uint256 deposit, uint64 deadline);
    event Paid(uint256 indexed listing, address indexed from, uint256 amount, uint256 paid);
    event Completed(uint256 indexed listing, address indexed buyer, uint256 toSeller, uint256 fee);
    event Walked(uint256 indexed listing, address indexed buyer, uint256 refund, uint256 toSeller, bool expired);
    event HoldMoved(uint256 indexed listing, address indexed from, address indexed to);
    event FeesSwept(address token, uint256 amount, address to);
    event OwnerChanged(address owner);
    event Owed(address indexed token, address indexed to, uint256 amount);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);

    error NotOwner();
    error NotSeller();
    error NotBuyer();
    error BadState();
    error BadParams();
    error Leaked();
    error IsPaused();
    error WrongValue();
    error TooLate();
    error NotYet();
    error SendFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address owner_, address usdg) {
        if (owner_ == LEAKED || owner_ == address(0)) revert Leaked();
        owner = owner_;
        if (usdg != address(0)) payable_[usdg] = true;
    }

    // ------------------------------------------------------------------ sellers

    /// @notice Put something on layaway. It moves into this contract until it sells or you delist it.
    /// Approve this contract for the item first.
    function list(Kind kind, address asset, uint256 id, uint256 amount, address payToken, uint256 price, uint16 depositBps, uint32 term)
        external
        nonReentrant
        returns (uint256 n)
    {
        if (paused) revert IsPaused();
        if (msg.sender == LEAKED) revert Leaked();
        if (price == 0 || depositBps < 500 || depositBps > 5000 || term < 1 days || term > 180 days) revert BadParams();
        if (payToken != address(0) && !payable_[payToken]) revert BadParams();
        if (kind == Kind.ERC721) {
            amount = 1;
            IERC721(asset).transferFrom(msg.sender, address(this), id);
            if (IERC721(asset).ownerOf(id) != address(this)) revert BadParams();
        } else if (kind == Kind.ERC1155) {
            if (amount == 0) revert BadParams();
            IERC1155(asset).safeTransferFrom(msg.sender, address(this), id, amount, "");
        } else {
            if (amount == 0) revert BadParams();
            id = 0;
            uint256 b = IERC20(asset).balanceOf(address(this));
            IERC20(asset).safeTransferFrom(msg.sender, address(this), amount);
            amount = IERC20(asset).balanceOf(address(this)) - b; // what actually arrived
            if (amount == 0) revert BadParams();
        }
        listings.push(Listing(msg.sender, kind, asset, id, amount, payToken, price, depositBps, term, State.Open, address(0), 0, 0));
        n = listings.length - 1;
        emit Listed(n, msg.sender, kind, asset, id, amount, payToken, price, depositBps, term);
    }

    /// @notice Take back something nobody has reserved yet.
    function delist(uint256 n) external nonReentrant {
        Listing storage l = listings[n];
        if (msg.sender != l.seller) revert NotSeller();
        if (l.state != State.Open) revert BadState();
        l.state = State.Closed;
        _sendBack(l);
        emit Delisted(n);
    }

    // ------------------------------------------------------------------ buyers

    /// @notice Reserve an item: pay at least the deposit now (more is fine), the rest before the deadline.
    /// For a token-priced listing approve this contract for `amount` first; for ETH send it as value.
    function reserve(uint256 n, uint256 amount) external payable nonReentrant {
        Listing storage l = listings[n];
        if (l.state != State.Open) revert BadState();
        if (msg.sender == LEAKED) revert Leaked();
        if (msg.sender == l.seller) revert BadParams();
        uint256 dep = depositOf(n);
        if (amount < dep) revert BadParams();
        if (amount > l.price) amount = l.price;
        _take(l.payToken, amount);
        l.state = State.Held;
        l.buyer = msg.sender;
        l.paid = amount;
        l.deadline = uint64(block.timestamp + l.term);
        emit Reserved(n, msg.sender, dep, l.deadline);
        emit Paid(n, msg.sender, amount, amount);
        if (l.paid == l.price) _complete(n, l);
    }

    /// @notice Pay toward a hold. Anyone can pay toward anyone's hold (a gift); only the buyer receives the item.
    /// Paying more than what is left takes only what is left.
    function pay(uint256 n, uint256 amount) external payable nonReentrant {
        Listing storage l = listings[n];
        if (l.state != State.Held) revert BadState();
        if (block.timestamp > l.deadline) revert TooLate();
        uint256 left = l.price - l.paid;
        if (amount > left) amount = left;
        if (amount == 0) revert BadParams();
        _take(l.payToken, amount);
        l.paid += amount;
        emit Paid(n, msg.sender, amount, l.paid);
        if (l.paid == l.price) _complete(n, l);
    }

    /// @notice Walk away: you get back everything you paid except the deposit; the seller keeps the deposit and the item.
    function walk(uint256 n) external nonReentrant {
        Listing storage l = listings[n];
        if (l.state != State.Held) revert BadState();
        if (msg.sender != l.buyer) revert NotBuyer();
        _unwind(n, l, false);
    }

    /// @notice After the deadline anyone can end an unpaid hold. It ends exactly as if the buyer had walked away.
    function expire(uint256 n) external nonReentrant {
        Listing storage l = listings[n];
        if (l.state != State.Held) revert BadState();
        if (block.timestamp <= l.deadline) revert NotYet();
        _unwind(n, l, true);
    }

    /// @notice Hand your hold, with everything paid so far, to someone else.
    function moveHold(uint256 n, address to) external {
        Listing storage l = listings[n];
        if (l.state != State.Held) revert BadState();
        if (msg.sender != l.buyer) revert NotBuyer();
        if (to == address(0) || to == LEAKED || to == l.seller) revert BadParams();
        l.buyer = to;
        emit HoldMoved(n, msg.sender, to);
    }

    // ------------------------------------------------------------------ internals

    function _complete(uint256 n, Listing storage l) internal {
        l.state = State.Done;
        uint256 fee = (l.price * feeBps) / BPS;
        fees[l.payToken] += fee;
        _pay(l.payToken, l.seller, l.price - fee);
        _send(l, l.buyer);
        emit Completed(n, l.buyer, l.price - fee, fee);
    }

    function _unwind(uint256 n, Listing storage l, bool expired) internal {
        uint256 dep = depositOf(n);
        uint256 refund = l.paid - dep;
        uint256 fee = (dep * feeBps) / BPS;
        address buyer = l.buyer;
        l.state = State.Closed;
        fees[l.payToken] += fee;
        _sendBack(l);
        _pay(l.payToken, l.seller, dep - fee);
        if (refund > 0) _pay(l.payToken, buyer, refund);
        emit Walked(n, buyer, refund, dep - fee, expired);
    }

    function _take(address token, uint256 amount) internal {
        if (token == address(0)) {
            if (msg.value != amount) revert WrongValue();
        } else {
            if (msg.value != 0) revert WrongValue();
            uint256 b = IERC20(token).balanceOf(address(this));
            IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
            if (IERC20(token).balanceOf(address(this)) - b != amount) revert BadParams();
        }
    }

    /// pays out, and if the receiver refuses (a contract with no receive, a blocked address) keeps it for them to
    /// withdraw: one party can never block the other's refund or sale
    function _pay(address token, address to, uint256 amount) internal {
        if (amount == 0) return;
        bool ok;
        if (token == address(0)) {
            (ok,) = to.call{value: amount, gas: 50_000}("");
        } else {
            (bool s, bytes memory r) = token.call(abi.encodeCall(IERC20.transfer, (to, amount)));
            ok = s && (r.length == 0 || abi.decode(r, (bool)));
        }
        if (!ok) {
            owed[token][to] += amount;
            emit Owed(token, to, amount);
        }
    }

    /// @notice Collect a payment that could not be sent to you directly, to any address you choose.
    function withdraw(address token, address to) external nonReentrant {
        uint256 a = owed[token][msg.sender];
        if (a == 0 || to == LEAKED) revert BadParams();
        owed[token][msg.sender] = 0;
        if (token == address(0)) {
            (bool ok,) = to.call{value: a}("");
            if (!ok) revert SendFailed();
        } else {
            IERC20(token).safeTransfer(to, a);
        }
        emit Withdrawn(token, to, a);
    }

    function _sendBack(Listing storage l) internal {
        if (l.kind == Kind.ERC721) IERC721(l.asset).transferFrom(address(this), l.seller, l.id);
        else if (l.kind == Kind.ERC20) _pay(l.asset, l.seller, l.amount);
        else _send(l, l.seller);
    }

    function _send(Listing storage l, address to) internal {
        if (l.kind == Kind.ERC721) IERC721(l.asset).safeTransferFrom(address(this), to, l.id);
        else if (l.kind == Kind.ERC1155) IERC1155(l.asset).safeTransferFrom(address(this), to, l.id, l.amount, "");
        else IERC20(l.asset).safeTransfer(to, l.amount);
    }

    // ------------------------------------------------------------------ owner

    /// @notice Send collected fees to the fee sink (the stakers). Anyone can call it.
    function sweep(address token) external nonReentrant {
        uint256 a = fees[token];
        address to = feeSink;
        if (a == 0 || to == address(0)) revert BadParams();
        fees[token] = 0;
        _pay(token, to, a);
        emit FeesSwept(token, a, to);
    }

    function setFee(uint16 bps) external onlyOwner {
        if (bps > 300) revert BadParams();
        feeBps = bps;
    }

    function setFeeSink(address to) external onlyOwner {
        if (to == LEAKED) revert Leaked();
        feeSink = to;
    }

    function allowPayToken(address token, bool ok) external onlyOwner {
        payable_[token] = ok;
    }

    function setPaused(bool p) external onlyOwner {
        paused = p;
    }

    function proposeOwner(address to) external onlyOwner {
        if (to == LEAKED) revert Leaked();
        pendingOwner = to;
    }

    function acceptOwner() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        owner = pendingOwner;
        pendingOwner = address(0);
        emit OwnerChanged(owner);
    }

    // ------------------------------------------------------------------ views

    function depositOf(uint256 n) public view returns (uint256) {
        Listing storage l = listings[n];
        return (l.price * l.depositBps + BPS - 1) / BPS; // rounded up
    }

    function get(uint256 n) external view returns (Listing memory) {
        return listings[n];
    }

    function count() external view returns (uint256) {
        return listings.length;
    }
}
