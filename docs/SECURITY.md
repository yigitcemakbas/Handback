# Security notes

Scope: `HandbackEscrow.sol`, `RentalRecord.sol`. `TestStablecoin.sol` is test-only (it has a public faucet) and must never be deployed to mainnet.

## Assets and trust assumptions

| Actor | Can | Cannot |
| --- | --- | --- |
| Tenant | Fund a lease, anchor evidence, answer a claim, propose a settlement, withdraw their credits | Take back the deposit before the process ends |
| Landlord | Sign offers, revoke offers, anchor evidence, return the deposit, file one claim after the lease ends, propose a settlement | Touch the deposit, claim before the lease ends or after the window, claim more than the deposit |
| Arbiter | Split the **disputed amount only**, before the deadline | Receive any funds, touch undisputed money, act outside the dispute stage |
| Owner | Allow-list tokens, pause **creation of new leases**, transfer ownership (two-step) | Move, freeze or redirect any deposit; pause claims, disputes or withdrawals; upgrade the code |
| Anyone | Call `finalize` once a deadline has passed (the outcome is fixed by the rules, not the caller) | Anything else |

**Core invariant** (asserted in `_close`, fuzzed in `testFuzz_DepositIsAlwaysConserved`):

```
paidToTenant + paidToLandlord == deposit             for every closed lease
token.balanceOf(escrow) == Σ withdrawable[account]   once all leases are closed
```

## OWASP Smart Contract Top 10 (2026)

| # | Risk | Mitigation in Handback | Test |
| --- | --- | --- | --- |
| SC01 | Access control | Role checks on every state-changing function (`onlyLandlord`, `onlyTenant`, `onlyArbiter`), run before status checks so the error names the real problem. Owner powers are minimal and enumerated above; `Ownable2Step` prevents ownership being sent to a wrong address. `RentalRecord.mint` is callable only by the bound escrow; binding is one-time and deployer-only. | `test_RevertWhen_NonOwnerAdmin`, `test_OwnerCannotTakeDeposits`, `test_RevertWhen_NonArbiterResolves`, `test_Records_OnlyEscrowCanMint` |
| SC02 | Business logic | An explicit state machine (`Active → Claimed → Disputed → Closed`) with an `onlyStatus` guard. Every state has a deadline and a default outcome, so funds can't be stuck. Accounting invariant asserted on close. | Fuzz test plus the per-path tests in `HandbackEscrow.t.sol` |
| SC03 | Price oracle manipulation | **Not applicable by design:** no oracles, no prices. Amounts are fixed in the deposit token. | — |
| SC04 | Flash-loan attacks | **Not applicable by design:** no decision depends on a balance, price or vote that could be borrowed within one transaction. | — |
| SC05 | Input validation | Offer validated in full: distinct non-zero parties, allow-listed token, non-zero deposit, end date in the future and within 5 years, expiry, nonce. Amounts bounded by `deposit` / `claimAmount` / `disputedAmount`. Label and reason length caps; evidence batch size 1–20. Unknown lease IDs revert with an explicit `LeaseNotFound(id)`. | `test_RevertWhen_*` (around 20 tests), Scenarios 5–6 in `Scenarios.ts` |
| SC06 | Unchecked external calls | `SafeERC20` for every transfer. Balance-delta check rejects fee-on-transfer tokens. `permit` wrapped in `try/catch`. Token metadata in `tokenURI` read with `try/catch`. | `test_FeeOnTransferTokenRejected`, front-run permit test in `LeaseLifecycle.ts` |
| SC07 | Arithmetic errors | Only one division, the 50/50 split: the odd unit goes to the tenant, and conservation is exact because `toLandlord = disputed − toTenant`. Basis-point stats are informational only. | `test_ArbiterTimeout_SplitsEvenly` (odd amount) |
| SC08 | Reentrancy | Checks-effects-interactions everywhere; `nonReentrant` (transient storage, EIP-1153) on deposit and withdraw; pull payments; records minted with `_mint` (no receiver callback). | `test_ReentrantWithdrawIsBlocked` (malicious tenant contract with a token callback) |
| SC09 | Integer overflow / underflow | Solidity 0.8 checked arithmetic. `unchecked` only for counters that can't overflow (lease ids, arbiter stats). Timestamps stored as `uint40` (good until year 36812); amounts as `uint128`. | Fuzzed with bounds up to 10k × 10⁶ |
| SC10 | Proxy & upgradeability | **Not upgradeable.** No proxy, no initializer to hijack. The record contract's one-time `bindEscrow` is deployer-only and can't be called twice. | `test_Records_BindingIsProtected` |

### OWASP "honourable mentions"

- **Permit front-running and nonce DoS**: handled by `try/catch` around `permit`; the deposit proceeds if the allowance exists.
- **Signature replay and cross-domain signatures**: EIP-712 domain (name, version, chainId, verifying contract), per-landlord nonces, `offerExpiry`, `cancelOffer`. `SignatureChecker` handles ECDSA malleability and supports ERC-1271 smart-contract wallets. (`test_SignatureNotValidOnAnotherDeployment`, `test_RevertWhen_OfferReplayed`, `test_RevertWhen_TermsTamperedAfterSigning`)
- **DoS via loops and state bloat**: no loops over user-controlled storage in any state-changing function; the evidence loop is capped at 20. Pull payments mean a blacklisted or reverting recipient can't block anyone else.
- **Front-running / MEV**: nothing to extract. Only the named tenant can submit an offer, and deadlines are days long, so validator timestamp drift (seconds) is irrelevant.

## Known limitations (non-code)

- The arbiter is a trusted human for the disputed amount only. Mitigated by caps (disputed amount only, deadline, public statistics), not eliminated.
- Reputation is pseudonymous: a holder can abandon an address with bad records.
- Stablecoin issuer risk (de-peg, or a blacklist on the escrow itself) is outside the protocol's control. The allow-list should contain only reputable, non-rebasing, non-fee tokens.
- Not audited.

## Tooling

- Hardhat 3 Solidity tests with forge-std cheatcodes and fuzzing
- `hardhat test --coverage`: 100% line coverage on the escrow
- `hardhat test --gas-stats`: per-function gas table
