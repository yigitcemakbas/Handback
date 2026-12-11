# Handback: Project Specification

**Rental deposits held by a smart contract, not by the landlord.**

This document follows the structure of the course's sample specification. It covers the overview and actors, the functional requirements, the security rules, the state machine, the test scenarios and the submission checklist. Every rule below is enforced in [`HandbackEscrow.sol`](../contracts/contracts/HandbackEscrow.sol) and backed by a named test.

---

## 1. Project overview: goal, actors and core use case

**Problem.** A tenant pays a security deposit at move-in, and the landlord holds it for the whole tenancy. At move-out, the landlord decides how much comes back. The tenant's only remedy is a slow, costly dispute. Evidence ("the scratch was already there") is easy to deny, and photos are easy to question.

**Goal.** The deposit sits in an escrow contract that neither side controls. Fixed rules and deadlines decide when money moves. Money that nobody disputes is paid out immediately, and only the disputed amount waits for a decision. Each closed lease leaves both sides a permanent, non-transferable rental record.

| Actor | Can | Cannot |
| --- | --- | --- |
| **Landlord** | Sign a lease offer off-chain (free). Release the deposit. File one damage claim with a written reason, within 14 days of the lease end. Propose a settlement. Withdraw their credited payouts. | Touch the deposit during the lease. Claim more than the deposit. Claim before the lease ends or after the window. Decide a dispute. |
| **Tenant** | Accept an offer and pay the deposit in one transaction (EIP-2612 permit). Accept all, part or none of a claim. Propose a settlement. Withdraw their credited payouts. | Release funds to themselves. File a claim. Decide a dispute. Reuse an offer. |
| **Arbiter** (named in the offer, agreed by both) | Split *only the disputed amount* between the two sides, before the deadline. | Receive any of the money. Touch the undisputed part. Act after the deadline. Act on leases where they are not named. |
| **Anyone** | Enforce an expired deadline with `finalize()`. Look up any lease or rental record. | Change any amount or party. |
| **Contract owner** | Allow-list deposit tokens. Pause the creation of *new* leases. | Move, freeze or redirect any deposit. Pause claims, disputes or withdrawals. |

> **Core requirement:** the project models a real lifecycle (offer, deposit, lease, claim, dispute, resolution, payout and record), not just storing and retrieving data.

---

## 2. Functional requirements: smart contract functionality

### Functions

| Function | Who | When |
| --- | --- | --- |
| `createLease(offer, landlordSig)` | Tenant named in the offer | Offer signed by the landlord, not expired, not used or cancelled |
| `createLeaseWithPermit(offer, sig, deadline, v, r, s)` | Tenant | Same as above, with approval and deposit in one transaction |
| `cancelOffer(nonce)` | Landlord | Before the tenant accepts |
| `recordEvidence(leaseId, kind, hashes[], labels[])` | Landlord, tenant or arbiter | Any time; 1 to 20 files per batch |
| `releaseDeposit(leaseId)` | Landlord | `Active` (any time) or `Claimed` (withdrawing the claim) |
| `fileClaim(leaseId, amount, reason)` | Landlord | `Active`, after the lease end, within 14 days; `0 < amount <= deposit` |
| `respondToClaim(leaseId, accepted)` | Tenant | `Claimed`, within 7 days; `accepted <= claim` |
| `proposeSettlement(leaseId, tenantShare)` | Landlord or tenant | `Disputed`; executes when both name the same split |
| `resolveDispute(leaseId, toTenant)` | Arbiter | `Disputed`, within 14 days; `toTenant <= disputed` |
| `finalize(leaseId)` | Anyone | After the current stage's deadline (applies the default outcome) |
| `withdraw(token)` | Anyone with a credited balance | Any time (pull payment) |
| `getLease(leaseId)` view | Anyone | Returns parties, amounts, status, outcome and deadline. Reverts `LeaseNotFound` for an unknown ID |
| `RentalRecord.recordsOf(address)` / `tokenURI(id)` views | Anyone | Rental passport: soulbound records with on-chain SVG |

### Data structures

| Kind | Where | Purpose |
| --- | --- | --- |
| `struct LeaseOffer` | Escrow | The terms the landlord signs (EIP-712): parties, token, deposit, end date, agreement hash, nonce, expiry |
| `struct Lease` | Escrow | Lease state, packed into 8 storage slots: parties, amounts, status, deadline, outcome |
| `struct Settlement`, `struct ArbiterStats` | Escrow | Pending settlement offers; each arbiter's public track record |
| `struct RecordData` | RentalRecord | What each soulbound record proves: lease, role, outcome, amounts, date |
| `mapping(uint256 => Lease) _leases` | Escrow | Every lease by ID (never deleted) |
| `mapping(address => uint256[]) _leasesOf` | Escrow | Each party's leases |
| `mapping(address => mapping(uint256 => bool)) nonceUsed` | Escrow | Offer replay protection |
| `mapping(address => mapping(address => uint256)) withdrawable` | Escrow | Pull-payment balances |
| `mapping(address => bool) allowedTokens` | Escrow | Stablecoin allow-list |
| `enum Status { None, Active, Claimed, Disputed, Closed }` | Escrow | The lifecycle (section 4) |
| `enum Outcome { …7 outcomes }` | Shared | *How* a lease closed (released, no claim, accepted, uncontested, settled, arbitrated, arbiter timeout) |
| `enum EvidenceKind`, `enum Role` | Escrow / shared | Evidence category; tenant or landlord on a record |
| Modifiers `onlyLandlord`, `onlyTenant`, `onlyArbiter`, `onlyStatus`, `leaseExists`, `nonReentrant`, `whenNotPaused`, `onlyOwner` | Escrow | Access control and state checks |
| Events (11) | Escrow | `LeaseCreated`, `OfferCancelled`, `EvidenceRecorded`, `ClaimFiled` (with reason), `ClaimAnswered`, `SettlementProposed`, `DisputeResolved`, `LeaseClosed`, `Credited`, `Withdrawn`, `TokenAllowed` |
| 25 custom errors | Escrow | Every rejection has a name, e.g. `NotLandlord`, `WrongStatus(expected, actual)`, `LeaseNotFound(id)` |

---

## 3. Security and design rules the implementation enforces

| Rule | How it is enforced | Proven by |
| --- | --- | --- |
| **Access control** | Only the landlord claims or releases; only the tenant answers; only the named arbiter rules. The owner has no function that moves deposits. Role modifiers run before status checks, so the error names the real problem. | Scenario 3; `test_RevertWhen_NonArbiterResolves`, `test_OwnerCannotTakeDeposits`, `test_RevertWhen_SubmittedByNonTenant` |
| **State transitions** | `onlyStatus` on every step; leases only move forward (section 4). `Closed` is terminal, and every state-changing call on it reverts. | Scenario 4; `test_RevertWhen_ActionOnClosedLease` |
| **Payment safety** | Checks-effects-interactions everywhere. Pull payments (`withdrawable` is zeroed before the transfer), a reentrancy guard, `SafeERC20`, a balance-delta check against fee-on-transfer tokens, and `assert(paidToTenant + paidToLandlord == deposit)` on every close. | Scenario 4; `test_Withdraw_PaysOnceOnly`, `test_ReentrantWithdrawIsBlocked`, `test_FeeOnTransferTokenRejected`, `testFuzz_DepositIsAlwaysConserved` |
| **Input validation** | Zero deposit, end date in the past or more than 5 years away, identical parties, unlisted token, expired or replayed offer, claim of 0 or more than the deposit, missing reason, oversized evidence batch, and unknown lease ID are all rejected. | Scenarios 5 and 6; `test_RevertWhen_EndDateInPastOrTooFar`, `test_RevertWhen_ZeroDeposit`, `test_RevertWhen_ClaimExceedsDepositOrByNonLandlord` |
| **Signature safety** | EIP-712 offers bound to chain ID and contract address, plus per-landlord nonces. Supports ERC-1271 smart-contract wallets. A front-run permit cannot block the deposit. | `test_RevertWhen_OfferReplayed`, `test_SignatureNotValidOnAnotherDeployment`, `test_RevertWhen_TermsTamperedAfterSigning` |
| **Auditability** | Leases are never deleted. Claim reasons, evidence hashes, answers, settlements and rulings are emitted as events, and the app rebuilds each lease's history from them. | `test_RecordEvidence_BatchEmitsOneEventPerFile`; the History panel in the app |
| **Ownership consistency** | Every lease stores its landlord, tenant and arbiter, and `_leasesOf` indexes them. Rental records are soulbound (transfers and approvals revert), so a record always belongs to the person it describes. | `test_Records_MintedToBothPartiesAndSoulbound` |
| **Liveness** | Every non-terminal state has a deadline and a default outcome that anyone can trigger. No deposit can be stuck. | Scenarios 7 and 8; `test_NoClaim_AutoRefundAfterWindow`, `test_ArbiterTimeout_SplitsEvenly` |

The full mapping to the **OWASP Smart Contract Top 10 (2026)** is in [SECURITY.md](SECURITY.md).

---

## 4. State machine: lease lifecycle

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Active: tenant accepts signed offer\n(deposit paid in)
    Active --> Claimed: landlord files claim\n(unclaimed part paid to tenant)
    Claimed --> Disputed: tenant disputes some or all
    Active --> Closed: landlord releases\nor no claim within 14 days
    Claimed --> Closed: tenant accepts all\nor no answer within 7 days\nor landlord withdraws claim
    Disputed --> Closed: settlement agreed\nor arbiter rules\nor 50/50 after 14 days
    Closed --> [*]
```

| Status | Money held by the contract | Who can move it on | Deadline and default |
| --- | --- | --- | --- |
| `Active` | Whole deposit | Landlord (`releaseDeposit`, `fileClaim`) | 14 days after the lease end: full refund to the tenant |
| `Claimed` | Claimed amount only | Tenant (`respondToClaim`), landlord (`releaseDeposit`) | 7 days: the claim stands |
| `Disputed` | Disputed amount only | Both (`proposeSettlement`), arbiter (`resolveDispute`) | 14 days: 50/50 split, odd unit to the tenant |
| `Closed` | Nothing (credited to `withdrawable`) | No one: **terminal** | None |

> **Important:** `Closed` is terminal, and a lease can never return to an earlier status. The deposit is paid out exactly once: `paidToTenant + paidToLandlord == deposit` is asserted on every close, and fuzz-tested.

The same diagram is drawn in the app on the *How it works* page.

---

## 5. Test scenarios: correct and incorrect flows

The suite for these scenarios is [`contracts/test/Scenarios.ts`](../contracts/test/Scenarios.ts):

```bash
cd contracts && npm run scenarios
```

| # | Scenario | Flow | Expected result |
| --- | --- | --- | --- |
| 1 | Happy path | Offer, then deposit, then lease ends, then landlord releases, then tenant withdraws | `Active` to `Closed`, full refund, record minted |
| 2 | Claim, dispute and ruling | Claim 400 of 1,200, then tenant accepts 100, then arbiter gives 200 back | `Active` to `Claimed` to `Disputed` to `Closed`; 800 released at once, final 1,000 / 200 |
| 3 | Unauthorized actions | Stranger releases; tenant claims; landlord answers or rules; tenant rules; owner withdraws | **Reverts:** `NotLandlord`, `NotTenant`, `NotArbiter`, `NothingToWithdraw` |
| 4 | Double payout | Withdraw twice; release, claim or finalize a closed lease | **Second call reverts:** `NothingToWithdraw`, `WrongStatus(Active, Closed)` |
| 5 | Unknown lease | `getLease(999)`, `fileClaim(999)`, `finalize(999)` | **Explicit error:** `LeaseNotFound(999)` |
| 6 | Limits and deadlines | Replayed offer, early claim, claim above the deposit, late claim, zero deposit, past end date | **Reverts:** `NonceAlreadyUsed`, `LeaseNotEnded`, `InvalidAmount`, `ClaimWindowClosed`, `ZeroDeposit`, `InvalidEndDate` |
| 7 | Silent landlord | No claim; `finalize` 1 second early, then on time | `TooEarly`, then `Active` to `Closed`, full refund |
| 8 | Silent arbiter | Dispute, then no ruling for 14 days, then `finalize` | `Disputed` to `Closed`, disputed amount split 50/50 |

The full suite has **65 tests**: 53 Solidity tests (including a fuzz test of deposit conservation and attack contracts for reentrancy and fee-on-transfer tokens) and 12 TypeScript end-to-end tests. Line coverage is 100% on the escrow contract.

**Live in the demo.** Every lease page has a **Rule checks** panel. It sends the forbidden calls from scenarios 3 to 5 to the deployed contract as dry runs (`eth_call`: no transaction, no gas) and shows the custom error each one is refused with.

---

## 6. Submission checklist

| Required deliverable | Where |
| --- | --- |
| Solidity contracts, commented and deployable | [`contracts/contracts/`](../contracts/contracts/): NatSpec on every public function. Deploy with `npm run deploy:local` or `deploy:sepolia`, then `verify:sepolia` publishes the source on Etherscan |
| Short specification or presentation of the problem and design | This document, plus [README.md](../README.md) and [PRESENTATION.md](PRESENTATION.md) |
| Lifecycle or state-machine diagram | Section 4, and the *How it works* page in the app |
| Screenshots or live demo of the main scenarios | Live demo script in [PRESENTATION.md](PRESENTATION.md), [screenshots of one full lease on Sepolia](screenshots/README.md), the in-app Rule checks panel, and `npm run scenarios` output |

| Evaluation criterion | Evidence |
| --- | --- |
| Correctness of the contract logic | 65 passing tests; conservation invariant asserted on-chain and fuzz-tested |
| Solidity concepts: structs, mappings, enums, modifiers, events | Section 2 (5 structs, 9 mappings, 4 enums, 8 modifiers, 11 events, 25 custom errors) |
| Security and access-control decisions | Section 3 and [SECURITY.md](SECURITY.md) (OWASP SC Top 10 2026) |
| Edge cases and invalid transitions | Scenarios 3 to 8; terminal `Closed` state; explicit `LeaseNotFound` |
| Quality of testing and demonstration | Scenario suite, attack contracts, fuzzing, coverage report, live rule checks |
| Clarity: what does the system guarantee? | The guarantees below |

### What Handback guarantees

1. **Every unit of the deposit is accounted for.** Paid to the tenant plus paid to the landlord always equals the deposit.
2. **Only the right person can act**, and the arbiter can only split the disputed part. The owner can never touch deposits.
3. **No money is ever stuck.** Every stage has a deadline and a default outcome that anyone can trigger.
4. **Nothing is paid twice.** Payouts are credited once and withdrawn once, and a closed lease cannot be reopened.
5. **Nothing is deleted.** Claims, reasons, evidence fingerprints and rulings are permanent on-chain events.
