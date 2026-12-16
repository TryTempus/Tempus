![Tempus](banner.jpg)

# Tempus

Layaway for tokens and NFTs on Robinhood Chain.

A seller lists a token, an NFT or an edition NFT with a price, a deposit (5–50%) and a time to pay (1–180 days). A buyer pays the deposit and the price is fixed for them. They pay the rest in any amounts before the deadline. If they stop paying, they get back everything except the deposit.

Site: https://trytempus.lol · X: https://x.com/TryTempus

## Contracts (Robinhood Chain, chain id 4663)

| Contract | Address |
|---|---|
| Tempus (layaway) | [`0x86c09F5493f426d2b66fc504d1483c69757B6C0C`](https://robinhoodchain.blockscout.com/address/0x86c09F5493f426d2b66fc504d1483c69757B6C0C) |
| Stake (fees to TEMPUS stakers) | [`0xeA54DCC67Cff4B067df3602eF94294B9A1798b4b`](https://robinhoodchain.blockscout.com/address/0xeA54DCC67Cff4B067df3602eF94294B9A1798b4b) |

Payments are in ETH or USDG.

## How a layaway works

1. **List.** The seller calls `list`. The item moves into the Tempus contract. Until someone pays a deposit, the seller can take it back with `delist`.
2. **Reserve.** A buyer calls `reserve` with at least the deposit. The price is now fixed for them, nobody else can buy the item, and the seller can no longer cancel.
3. **Pay.** Anyone can call `pay` toward a hold, in any amount, until the deadline. Paying more than what's left takes only what's left.
4. **Complete.** The payment that reaches the full price sends the item to the buyer and the price, less the fee, to the seller, in the same transaction.
5. **Walk away or expire.** The buyer can call `walk` at any time. After the deadline anyone can call `expire`. Both end the hold the same way: the buyer gets back everything they paid except the deposit, the seller gets the deposit (less the fee) and the item.

The fee is 2% of completed sales and of kept deposits. It goes to the Stake contract, where TEMPUS stakers earn it in ETH and USDG, in proportion to their stake and how long it was staked.

## What the owner can and can't do

The owner can set the fee (capped at 3% in the code), choose where fees go, allow payment tokens, pause **new listings**, and hand over ownership in two steps.

The owner can't move items or payments, cancel a hold, or change a hold's price or deadline. Pausing never stops payments, refunds, expiries or withdrawals.

If a payment can't be pushed to someone (for example a contract that refuses ETH), the amount is kept in the contract for them to collect with `withdraw`, so one party can never block the other's refund or sale.

## Tests

```
cd contracts
forge install OpenZeppelin/openzeppelin-contracts@v5.4.0 foundry-rs/forge-std --no-git
forge test
```

15 tests, including fuzz tests (1,000 runs each) and invariant tests that run random sequences of listings, payments, walk-aways, expiries and delistings and check that:

- the contract always holds exactly the money paid toward open holds plus uncollected fees
- every listed or held item is in the contract, every completed one is with its buyer, every ended one is back with its seller
- no hold ever records more paid than its price, or less than its deposit

`npm test` runs the server against a local chain (needs [anvil](https://getfoundry.sh)). `npm run test:site` runs the website in a browser with a test wallet through listing, paying off, walking away, expiry and staking.

## Repository

- `contracts/`: Solidity (0.8.28, OpenZeppelin 5.4)
- `server/`: Node service that follows the contract, serves the site and the API, and runs the keeper (it ends overdue holds and sends fees to stakers; both are open to anyone)
- `web/`: the website source (three.js, ethers)
- `launcher/`: the one-file server installer
- `test/`: server and site tests

## Status

Not audited. Tempus is an experiment, not an investment. Only use what you can afford to lose.
