// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Stake TEMPUS, earn the layaway fees. Tempus sends its fees here in ETH and USDG; each staker earns their
/// share of whatever arrives while they are staked. Fees that arrive before anyone stakes wait for the first stakers.
/// @dev The owner only sets which token is staked, once. Nobody can take staked tokens or fees.
contract Stake is ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public constant LEAKED = 0xF73dF072aC0c1Cbab5f76Ba0588d47B406d14fa8;
    address public constant ETH = address(0);

    address public owner;
    IERC20 public token;
    IERC20 public immutable usdg;
    uint256 public totalStaked;
    mapping(address => uint256) public staked;

    // per reward (ETH, USDG): reward per staked token (1e27 scale), what has been counted, what each staker is owed
    mapping(address => uint256) public accPer;
    mapping(address => uint256) public counted;
    mapping(address => mapping(address => uint256)) public debt;
    mapping(address => mapping(address => uint256)) public earned;

    event TokenSet(address token);
    event Staked(address indexed who, uint256 amount);
    event Unstaked(address indexed who, uint256 amount);
    event Claimed(address indexed who, uint256 eth, uint256 usdg);

    error NotOwner();
    error AlreadySet();
    error NoToken();
    error Nothing();
    error Leaked();
    error SendFailed();

    constructor(address owner_, address usdg_) {
        if (owner_ == LEAKED) revert Leaked();
        owner = owner_;
        usdg = IERC20(usdg_);
    }

    receive() external payable {}

    /// @notice Set the staked token once TEMPUS is launched. Once.
    function setToken(address t) external {
        if (msg.sender != owner) revert NotOwner();
        if (address(token) != address(0)) revert AlreadySet();
        token = IERC20(t);
        emit TokenSet(t);
    }

    function _bal(address r) internal view returns (uint256) {
        if (r == ETH) return address(this).balance;
        uint256 b = usdg.balanceOf(address(this));
        // if TEMPUS were ever USDG itself the stake would count as fees; it isn't, but keep them apart anyway
        return address(token) == address(usdg) ? b - totalStaked : b;
    }

    /// counts newly arrived fees into the per-token rate (only when someone is staked to receive them)
    function _harvest(address r) internal {
        if (totalStaked == 0) return;
        uint256 b = _bal(r);
        if (b > counted[r]) {
            accPer[r] += ((b - counted[r]) * 1e27) / totalStaked;
            counted[r] = b;
        }
    }

    function _settle(address who) internal {
        for (uint256 i; i < 2; i++) {
            address r = i == 0 ? ETH : address(usdg);
            _harvest(r);
            earned[r][who] += (staked[who] * accPer[r]) / 1e27 - debt[r][who];
        }
    }

    function _reset(address who) internal {
        debt[ETH][who] = (staked[who] * accPer[ETH]) / 1e27;
        debt[address(usdg)][who] = (staked[who] * accPer[address(usdg)]) / 1e27;
    }

    function stake(uint256 amount) external nonReentrant {
        if (address(token) == address(0)) revert NoToken();
        if (amount == 0) revert Nothing();
        if (msg.sender == LEAKED) revert Leaked();
        _settle(msg.sender);
        uint256 b = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        amount = token.balanceOf(address(this)) - b;
        staked[msg.sender] += amount;
        totalStaked += amount;
        _reset(msg.sender);
        emit Staked(msg.sender, amount);
    }

    function unstake(uint256 amount) external nonReentrant {
        if (amount == 0 || amount > staked[msg.sender]) revert Nothing();
        _settle(msg.sender);
        staked[msg.sender] -= amount;
        totalStaked -= amount;
        _reset(msg.sender);
        token.safeTransfer(msg.sender, amount);
        emit Unstaked(msg.sender, amount);
    }

    function claim() external nonReentrant returns (uint256 e, uint256 u) {
        _settle(msg.sender);
        _reset(msg.sender);
        e = earned[ETH][msg.sender];
        u = earned[address(usdg)][msg.sender];
        if (e == 0 && u == 0) revert Nothing();
        earned[ETH][msg.sender] = 0;
        earned[address(usdg)][msg.sender] = 0;
        counted[ETH] -= e;
        counted[address(usdg)] -= u;
        if (u > 0) usdg.safeTransfer(msg.sender, u);
        if (e > 0) {
            (bool ok,) = msg.sender.call{value: e}("");
            if (!ok) revert SendFailed();
        }
        emit Claimed(msg.sender, e, u);
    }

    /// what `who` could claim right now
    function pending(address who) external view returns (uint256 e, uint256 u) {
        for (uint256 i; i < 2; i++) {
            address r = i == 0 ? ETH : address(usdg);
            uint256 acc = accPer[r];
            if (totalStaked > 0) {
                uint256 b = _bal(r);
                if (b > counted[r]) acc += ((b - counted[r]) * 1e27) / totalStaked;
            }
            uint256 v = earned[r][who] + (staked[who] * acc) / 1e27 - debt[r][who];
            if (i == 0) e = v;
            else u = v;
        }
    }
}
