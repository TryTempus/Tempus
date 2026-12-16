// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Tempus} from "../src/Tempus.sol";
import {Tok, Nft} from "./Mocks.sol";

/// Random sellers and buyers list, reserve, pay, walk away, let deadlines pass and delist, in any order.
contract Handler is Test {
    Tempus public t;
    Nft public nft;
    Tok public usdg;
    address[4] public actors;
    uint256 public nextId = 1;
    uint256 public completed;
    uint256 public unwound;

    constructor(Tempus t_, Nft nft_, Tok usdg_) {
        t = t_;
        nft = nft_;
        usdg = usdg_;
        for (uint256 i; i < 4; i++) {
            actors[i] = makeAddr(string(abi.encodePacked("actor", vm.toString(i))));
            vm.deal(actors[i], 1e30);
            usdg.mint(actors[i], 1e30);
            vm.startPrank(actors[i]);
            nft.setApprovalForAll(address(t), true);
            usdg.approve(address(t), type(uint256).max);
            vm.stopPrank();
        }
    }

    function _a(uint256 s) internal view returns (address) {
        return actors[s % 4];
    }

    function list(uint256 who, uint96 price, uint16 dep, uint32 term, bool inUsdg) external {
        address s = _a(who);
        price = uint96(bound(price, 1e6, 1e24));
        dep = uint16(bound(dep, 500, 5000));
        term = uint32(bound(term, 1 days, 180 days));
        uint256 id = nextId++;
        nft.mint(s, id);
        vm.prank(s);
        t.list(Tempus.Kind.ERC721, address(nft), id, 1, inUsdg ? address(usdg) : address(0), price, dep, term);
    }

    function _pick(uint256 n) internal view returns (bool, uint256) {
        uint256 c = t.count();
        if (c == 0) return (false, 0);
        return (true, n % c);
    }

    function reserve(uint256 who, uint256 n, uint96 extra) external {
        (bool ok, uint256 i) = _pick(n);
        if (!ok) return;
        Tempus.Listing memory l = t.get(i);
        address b = _a(who);
        if (l.state != Tempus.State.Open || b == l.seller) return;
        uint256 amt = t.depositOf(i) + bound(extra, 0, l.price);
        if (amt > l.price) amt = l.price;
        vm.prank(b);
        if (l.payToken == address(0)) t.reserve{value: amt}(i, amt);
        else t.reserve(i, amt);
        if (t.get(i).state == Tempus.State.Done) completed++;
    }

    function pay(uint256 who, uint256 n, uint96 amt) external {
        (bool ok, uint256 i) = _pick(n);
        if (!ok) return;
        Tempus.Listing memory l = t.get(i);
        if (l.state != Tempus.State.Held || block.timestamp > l.deadline) return;
        uint256 left = l.price - l.paid;
        uint256 a = bound(amt, 1, left);
        vm.prank(_a(who));
        if (l.payToken == address(0)) t.pay{value: a}(i, a);
        else t.pay(i, a);
        if (t.get(i).state == Tempus.State.Done) completed++;
    }

    function walk(uint256 n) external {
        (bool ok, uint256 i) = _pick(n);
        if (!ok) return;
        Tempus.Listing memory l = t.get(i);
        if (l.state != Tempus.State.Held) return;
        vm.prank(l.buyer);
        t.walk(i);
        unwound++;
    }

    function expire(uint256 n, uint32 wait) external {
        (bool ok, uint256 i) = _pick(n);
        if (!ok) return;
        vm.warp(block.timestamp + bound(wait, 0, 200 days));
        Tempus.Listing memory l = t.get(i);
        if (l.state != Tempus.State.Held || block.timestamp <= l.deadline) return;
        t.expire(i);
        unwound++;
    }

    function delist(uint256 n) external {
        (bool ok, uint256 i) = _pick(n);
        if (!ok) return;
        Tempus.Listing memory l = t.get(i);
        if (l.state != Tempus.State.Open) return;
        vm.prank(l.seller);
        t.delist(i);
    }
}

contract TempusInvariants is Test {
    Tempus t;
    Nft nft;
    Tok usdg;
    Handler h;

    function setUp() public {
        usdg = new Tok("USDG");
        nft = new Nft();
        t = new Tempus(makeAddr("admin"), address(usdg));
        h = new Handler(t, nft, usdg);
        targetContract(address(h));
    }

    /// The contract always holds exactly what it owes: every payment toward an open hold, plus uncollected fees.
    function invariant_moneyIsAllAccountedFor() public view {
        uint256 eth;
        uint256 usd;
        for (uint256 i; i < t.count(); i++) {
            Tempus.Listing memory l = t.get(i);
            if (l.state != Tempus.State.Held) continue;
            if (l.payToken == address(0)) eth += l.paid;
            else usd += l.paid;
        }
        assertEq(address(t).balance, eth + t.fees(address(0)), "eth");
        assertEq(usdg.balanceOf(address(t)), usd + t.fees(address(usdg)), "usdg");
    }

    /// Every listed or held item is in the contract; every finished one has left it.
    function invariant_itemsAreWhereTheStateSays() public view {
        for (uint256 i; i < t.count(); i++) {
            Tempus.Listing memory l = t.get(i);
            address at = nft.ownerOf(l.id);
            if (l.state == Tempus.State.Open || l.state == Tempus.State.Held) assertEq(at, address(t));
            else if (l.state == Tempus.State.Done) assertEq(at, l.buyer);
            else assertEq(at, l.seller);
        }
    }

    /// A hold never records more paid than the price, and never less than its deposit.
    function invariant_paidStaysInRange() public view {
        for (uint256 i; i < t.count(); i++) {
            Tempus.Listing memory l = t.get(i);
            if (l.state != Tempus.State.Held) continue;
            assertLe(l.paid, l.price);
            assertGe(l.paid, t.depositOf(i));
        }
    }
}
