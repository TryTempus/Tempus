// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Stake} from "../src/Stake.sol";
import {Tempus} from "../src/Tempus.sol";
import {Tok, Nft} from "./Mocks.sol";

contract StakeTest is Test {
    Stake st;
    Tok usdg;
    Tok lay;
    address admin = makeAddr("admin");
    address a = makeAddr("a");
    address b = makeAddr("b");

    function setUp() public {
        usdg = new Tok("USDG");
        lay = new Tok("TEMPUS");
        st = new Stake(admin, address(usdg));
        lay.mint(a, 1000e18);
        lay.mint(b, 1000e18);
        vm.prank(a);
        lay.approve(address(st), type(uint256).max);
        vm.prank(b);
        lay.approve(address(st), type(uint256).max);
    }

    function _fees(uint256 e, uint256 u) internal {
        vm.deal(address(this), e);
        (bool ok,) = address(st).call{value: e}("");
        assertTrue(ok);
        usdg.mint(address(st), u);
    }

    function test_feesSplitByStakeAndTime() public {
        vm.prank(a);
        vm.expectRevert(Stake.NoToken.selector);
        st.stake(1);
        vm.prank(b);
        vm.expectRevert(Stake.NotOwner.selector);
        st.setToken(address(lay));
        vm.prank(admin);
        st.setToken(address(lay));
        vm.prank(admin);
        vm.expectRevert(Stake.AlreadySet.selector);
        st.setToken(address(usdg));
        _fees(1 ether, 100e18); // before anyone stakes: waits for the first stakers
        vm.prank(a);
        st.stake(100e18);
        vm.prank(b);
        st.stake(300e18);
        (uint256 e, uint256 u) = st.pending(a);
        assertEq(e, 1 ether, "a was alone when the early fees were counted");
        assertEq(u, 100e18);
        _fees(4 ether, 400e18);
        (e, u) = st.pending(a);
        assertEq(e, 2 ether);
        (uint256 eb, uint256 ub) = st.pending(b);
        assertEq(eb, 3 ether);
        assertEq(ub, 300e18);
        vm.prank(a);
        st.claim();
        assertEq(a.balance, 2 ether);
        assertEq(usdg.balanceOf(a), 200e18);
        vm.prank(b);
        st.unstake(300e18);
        _fees(1 ether, 0);
        (e,) = st.pending(a);
        assertEq(e, 1 ether, "only a is staked now");
        vm.prank(b);
        st.claim();
        assertEq(b.balance, 3 ether);
        assertEq(lay.balanceOf(b), 1000e18);
    }

    function test_fuzzNeverPaysOutMoreThanArrived(uint96 x, uint96 y, uint64 f1, uint64 f2) public {
        vm.prank(admin);
        st.setToken(address(lay));
        x = uint96(bound(x, 1, 1000e18));
        y = uint96(bound(y, 1, 1000e18));
        vm.prank(a);
        st.stake(x);
        _fees(f1, f1);
        vm.prank(b);
        st.stake(y);
        _fees(f2, f2);
        (uint256 ea, uint256 ua) = st.pending(a);
        (uint256 eb, uint256 ub) = st.pending(b);
        assertLe(ea + eb, uint256(f1) + f2);
        assertLe(ua + ub, uint256(f1) + f2);
        assertApproxEqAbs(ea + eb, uint256(f1) + f2, 1000); // rounding dust stays in the contract, never overpaid
        if (ea + ua > 0) {
            vm.prank(a);
            st.claim();
        }
        if (eb + ub > 0) {
            vm.prank(b);
            st.claim();
        }
        assertLe(address(st).balance, 1000);
    }

    function test_tempusFeesReachStakers() public {
        Tempus lb = new Tempus(admin, address(usdg));
        vm.prank(admin);
        lb.setFeeSink(address(st));
        vm.prank(admin);
        st.setToken(address(lay));
        vm.prank(a);
        st.stake(10e18);
        Nft nft = new Nft();
        nft.mint(b, 1);
        vm.startPrank(b);
        nft.setApprovalForAll(address(lb), true);
        uint256 n = lb.list(Tempus.Kind.ERC721, address(nft), 1, 0, address(0), 1 ether, 1000, 7 days);
        vm.stopPrank();
        address c = makeAddr("c");
        vm.deal(c, 2 ether);
        vm.prank(c);
        lb.reserve{value: 1 ether}(n, 1 ether);
        lb.sweep(address(0));
        (uint256 e,) = st.pending(a);
        assertEq(e, 0.02 ether);
    }
}
