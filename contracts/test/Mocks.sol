// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";

contract Tok is ERC20 {
    constructor(string memory n) ERC20(n, n) {}
    function mint(address to, uint256 a) external { _mint(to, a); }
}

contract Nft is ERC721 {
    constructor() ERC721("Hold", "HOLD") {}
    function mint(address to, uint256 id) external { _mint(to, id); }
    function _baseURI() internal pure override returns (string memory) { return "ipfs://meta/"; }
}

contract Multi is ERC1155 {
    constructor() ERC1155("") {}
    function mint(address to, uint256 id, uint256 a) external { _mint(to, id, a, ""); }
}

/// a seller or buyer contract that refuses ETH
contract Refuser {
    receive() external payable { revert("no"); }
    function call(address to, bytes calldata data) external payable returns (bytes memory) {
        (bool ok, bytes memory r) = to.call{value: msg.value}(data);
        require(ok, "call failed");
        return r;
    }
    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) { return this.onERC721Received.selector; }
}
