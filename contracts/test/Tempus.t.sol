// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Tempus} from "../src/Tempus.sol";
import {Tok, Nft, Multi, Refuser} from "./Mocks.sol";

contract Base is Test {
    Tempus lb;
    Tok usdg;
    Tok coin;
    Nft nft;
    Multi multi;
    address admin = makeAddr("admin");
    address seller = makeAddr("seller");
    address buyer = makeAddr("buyer");
    address friend = makeAddr("friend");
    address sink = makeAddr("sink");
    address constant LEAKED = 0xF73dF072aC0c1Cbab5f76Ba0588d47B406d14fa8;

    function setUp() public virtual {
        usdg = new Tok("USDG");
        coin = new Tok("COIN");
        nft = new Nft();
        multi = new Multi();
        lb = new Tempus(admin, address(usdg));
        vm.prank(admin);
        lb.setFeeSink(sink);
        nft.mint(seller, 7);
        multi.mint(seller, 3, 10);
        coin.mint(seller, 1e24);
        for (uint256 i; i < 3; i++) {
            address a = [buyer, friend, seller][i];
            vm.deal(a, 100 ether);
            usdg.mint(a, 1e24);
            vm.startPrank(a);
            usdg.approve(address(lb), type(uint256).max);
            coin.approve(address(lb), type(uint256).max);
            nft.setApprovalForAll(address(lb), true);
            multi.setApprovalForAll(address(lb), true);
            vm.stopPrank();
        }
    }

    function _listNft(uint256 price) internal returns (uint256) {
        vm.prank(seller);
        return lb.list(Tempus.Kind.ERC721, address(nft), 7, 0, address(0), price, 2000, 30 days);
    }
}

contract TempusTest is Base {
    function test_nftPaidOffInInstallments() public {
        uint256 n = _listNft(1 ether);
        assertEq(nft.ownerOf(7), address(lb), "on hold in escrow");
        vm.prank(buyer);
        lb.reserve{value: 0.2 ether}(n, 0.2 ether);
        assertEq(uint8(lb.get(n).state), uint8(Tempus.State.Held));
        vm.prank(buyer);
        lb.pay{value: 0.5 ether}(n, 0.5 ether);
        // a friend chips in the rest as a gift; overpaying takes only what's left
        uint256 s0 = seller.balance;
        vm.prank(friend);
        lb.pay{value: 0.3 ether}(n, 0.3 ether);
        assertEq(nft.ownerOf(7), buyer, "the buyer gets it, not the payer");
        assertEq(seller.balance - s0, 0.98 ether, "seller paid, minus the 2% fee");
        assertEq(lb.fees(address(0)), 0.02 ether);
        lb.sweep(address(0));
        assertEq(sink.balance, 0.02 ether);
        assertEq(uint8(lb.get(n).state), uint8(Tempus.State.Done));
    }

    function test_walkAwayKeepsEverythingButTheDeposit() public {
        uint256 n = _listNft(1 ether);
        vm.prank(buyer);
        lb.reserve{value: 0.3 ether}(n, 0.3 ether); // more than the deposit up front
        vm.prank(buyer);
        lb.pay{value: 0.4 ether}(n, 0.4 ether);
        uint256 b0 = buyer.balance;
        uint256 s0 = seller.balance;
        vm.prank(friend);
        vm.expectRevert(Tempus.NotBuyer.selector);
        lb.walk(n);
        vm.prank(buyer);
        lb.walk(n);
        assertEq(buyer.balance - b0, 0.5 ether, "paid 0.7, deposit 0.2: 0.5 back");
        assertEq(seller.balance - s0, 0.196 ether, "seller keeps the deposit minus 2%");
        assertEq(nft.ownerOf(7), seller, "and the NFT back");
        assertEq(address(lb).balance, 0.004 ether, "only the fee is left here");
    }

    function test_expiryEndsItTheSameWayAndAnyoneCanCallIt() public {
        uint256 n = _listNft(1 ether);
        vm.prank(buyer);
        lb.reserve{value: 0.5 ether}(n, 0.5 ether);
        vm.expectRevert(Tempus.NotYet.selector);
        lb.expire(n);
        vm.warp(block.timestamp + 30 days + 1);
        vm.prank(buyer);
        vm.expectRevert(Tempus.TooLate.selector);
        lb.pay{value: 0.5 ether}(n, 0.5 ether);
        uint256 b0 = buyer.balance;
        vm.prank(friend);
        lb.expire(n);
        assertEq(buyer.balance - b0, 0.3 ether);
        assertEq(nft.ownerOf(7), seller);
    }

    function test_usdgPricedTokensAndMultiEditions() public {
        vm.prank(seller);
        uint256 a = lb.list(Tempus.Kind.ERC20, address(coin), 0, 1e21, address(usdg), 500e18, 1000, 7 days);
        vm.prank(seller);
        uint256 m = lb.list(Tempus.Kind.ERC1155, address(multi), 3, 4, address(usdg), 200e18, 2500, 14 days);
        vm.prank(buyer);
        lb.reserve(a, 50e18);
        vm.prank(buyer);
        lb.pay(a, 1000e18); // capped to what's left
        assertEq(coin.balanceOf(buyer), 1e21);
        vm.prank(buyer);
        lb.reserve(m, 200e18); // paid in full at once
        assertEq(multi.balanceOf(buyer, 3), 4);
        assertEq(lb.fees(address(usdg)), 14e18);
        // ETH sent to a token-priced listing is refused
        vm.prank(seller);
        uint256 c = lb.list(Tempus.Kind.ERC20, address(coin), 0, 1e18, address(usdg), 10e18, 1000, 7 days);
        vm.prank(buyer);
        vm.expectRevert(Tempus.WrongValue.selector);
        lb.reserve{value: 1}(c, 1e18);
    }

    function test_movingAHold() public {
        uint256 n = _listNft(1 ether);
        vm.prank(buyer);
        lb.reserve{value: 0.4 ether}(n, 0.4 ether);
        vm.prank(friend);
        vm.expectRevert(Tempus.NotBuyer.selector);
        lb.moveHold(n, friend);
        vm.prank(buyer);
        vm.expectRevert(Tempus.BadParams.selector);
        lb.moveHold(n, LEAKED);
        vm.prank(buyer);
        lb.moveHold(n, friend);
        vm.prank(friend);
        lb.pay{value: 0.6 ether}(n, 0.6 ether);
        assertEq(nft.ownerOf(7), friend);
    }

    function test_rules() public {
        uint256 n = _listNft(1 ether);
        vm.prank(seller);
        vm.expectRevert(Tempus.BadParams.selector);
        lb.reserve{value: 0.2 ether}(n, 0.2 ether); // not your own
        vm.prank(buyer);
        vm.expectRevert(Tempus.BadParams.selector);
        lb.reserve{value: 0.1 ether}(n, 0.1 ether); // below the deposit
        vm.prank(buyer);
        vm.expectRevert(Tempus.WrongValue.selector);
        lb.reserve{value: 0.1 ether}(n, 0.2 ether);
        vm.deal(LEAKED, 1 ether);
        vm.prank(LEAKED);
        vm.expectRevert(Tempus.Leaked.selector);
        lb.reserve{value: 0.2 ether}(n, 0.2 ether);
        vm.prank(buyer);
        vm.expectRevert(Tempus.NotSeller.selector);
        lb.delist(n);
        vm.prank(buyer);
        lb.reserve{value: 0.2 ether}(n, 0.2 ether);
        vm.prank(seller);
        vm.expectRevert(Tempus.BadState.selector);
        lb.delist(n); // can't pull it out from under a buyer
        vm.startPrank(seller);
        vm.expectRevert(Tempus.BadParams.selector);
        lb.list(Tempus.Kind.ERC20, address(coin), 0, 1, address(0), 1, 100, 7 days); // deposit under 5%
        vm.expectRevert(Tempus.BadParams.selector);
        lb.list(Tempus.Kind.ERC20, address(coin), 0, 1, address(coin), 1, 1000, 7 days); // pay token not allowed
        vm.stopPrank();
        vm.prank(admin);
        vm.expectRevert(Tempus.BadParams.selector);
        lb.setFee(301);
        vm.prank(admin);
        lb.setPaused(true);
        vm.prank(seller);
        vm.expectRevert(Tempus.IsPaused.selector);
        lb.list(Tempus.Kind.ERC20, address(coin), 0, 1, address(0), 1, 1000, 7 days);
        // pausing never touches holds already running
        vm.prank(buyer);
        lb.pay{value: 0.8 ether}(n, 0.8 ether);
        assertEq(nft.ownerOf(7), buyer);
    }

    function test_delistReturnsIt() public {
        uint256 n = _listNft(1 ether);
        vm.prank(seller);
        lb.delist(n);
        assertEq(nft.ownerOf(7), seller);
        vm.prank(buyer);
        vm.expectRevert(Tempus.BadState.selector);
        lb.reserve{value: 0.2 ether}(n, 0.2 ether);
    }

    function test_aSellerThatRefusesEthCannotBlockTheBuyer() public {
        Refuser r = new Refuser();
        nft.mint(address(r), 9);
        r.call(address(nft), abi.encodeWithSignature("setApprovalForAll(address,bool)", address(lb), true));
        bytes memory ret = r.call(address(lb), abi.encodeCall(Tempus.list, (Tempus.Kind.ERC721, address(nft), 9, 0, address(0), 1 ether, 2000, 7 days)));
        uint256 n = abi.decode(ret, (uint256));
        vm.prank(buyer);
        lb.reserve{value: 0.5 ether}(n, 0.5 ether);
        uint256 b0 = buyer.balance;
        vm.prank(buyer);
        lb.walk(n); // works even though the seller can't take ETH
        assertEq(buyer.balance - b0, 0.3 ether);
        assertEq(lb.owed(address(0), address(r)), 0.196 ether, "kept for the seller to withdraw");
        r.call(address(lb), abi.encodeCall(Tempus.withdraw, (address(0), seller)));
        assertEq(lb.owed(address(0), address(r)), 0);
    }

    function test_fuzzMoneyAlwaysAddsUp(uint96 price, uint16 depBps, uint96 up, uint96 more, bool walkAway) public {
        price = uint96(bound(price, 1e9, 50 ether));
        depBps = uint16(bound(depBps, 500, 5000));
        vm.prank(seller);
        uint256 n = lb.list(Tempus.Kind.ERC721, address(nft), 7, 0, address(0), price, depBps, 10 days);
        uint256 dep = lb.depositOf(n);
        uint256 first = bound(up, dep, price);
        vm.prank(buyer);
        lb.reserve{value: first}(n, first);
        if (lb.get(n).state == Tempus.State.Held) {
            uint256 m = bound(more, 0, price - first);
            if (m > 0) {
                vm.prank(buyer);
                lb.pay{value: m}(n, m);
            }
        }
        if (lb.get(n).state == Tempus.State.Held && walkAway) {
            uint256 paid = lb.get(n).paid;
            uint256 b0 = buyer.balance;
            vm.prank(buyer);
            lb.walk(n);
            assertEq(buyer.balance - b0, paid - dep, "everything back except the deposit");
            assertEq(nft.ownerOf(7), seller);
        }
        // the contract holds exactly the fees plus whatever is paid toward a live hold
        uint256 live = lb.get(n).state == Tempus.State.Held ? lb.get(n).paid : 0;
        assertEq(address(lb).balance, lb.fees(address(0)) + live);
    }
}
