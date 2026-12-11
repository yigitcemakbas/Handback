# Presentation guide

A suggested 8–10 minute structure: about 2 minutes of problem, 5 of live demo and 2 of "how it's built", then questions.

## Before class

The demo runs on **Sepolia**, the whole lease lifecycle on one lease, live. The offer the landlord signs in class lasts **1 minute** (the demo default), so it ends while you show the evidence and the rule checks, and the claim, dispute and ruling follow on the same lease. A big countdown on the lease page shows it running out, second by second.

**Once:** `cd contracts && npm run demo:sepolia` funds the three demo accounts and gives the tenant test tUSD. It also prepares a spare ended lease. If anything goes wrong live, open that one from **Leases** and carry on from step 6.

**Just before the talk:** `cd app && npm run dev`, open http://localhost:5173, zoom to about 125%, and check that no account in the presenter bar says **Top up**. Sepolia blocks take about 12 seconds, so each transaction takes 12 to 20 seconds. A box in the corner counts the seconds and links to Etherscan; fill the pause with the "Say" column.

**If the live demo can't run** (no wifi, Sepolia down): [docs/screenshots](screenshots/README.md) has the same flow, step by step, from a real lease on Sepolia.

Every input is prefilled and the sample photos are built in, so the demo is only clicks. After each step an **Act as …** button shows whose turn it is.

**Where the deposit is**, the panel at the top of the lease page, is the payoff: Tenant ← Escrow contract → Landlord. Every time money moves, the numbers count up with a green or orange "+" flash, the arrows light up and the bar under them shifts. It scrolls itself into view, so you never have to scroll back up.

## 1. The problem (about 2 minutes, no slides needed)

- "Who here has rented a flat? Who got their full deposit back?"
- When you pay a deposit, the landlord holds the money **and** decides whether you get it back. Your only remedy is a court.
- The UK made deposit-protection schemes mandatory in 2007 because this was so widespread. Most countries have nothing like it.
- The blockchain angle: the real problem isn't damage assessment, it's **custody, deadlines and evidence**. Those are exactly the things a smart contract does well.

## 2. Live demo (about 5 minutes)

| Step | Act as | Do | Say |
| --- | --- | --- | --- |
| 1 | Landlord | **New offer** (already filled in, lease length 1 min) → **Sign offer** | "No gas. The landlord just signs the terms with EIP-712, and this link is the whole offer. The lease is 1 minute long so we can see it end today." Then go straight to steps 2–4 and talk while the blocks confirm: the tenant must pay within that minute, and the photo should be anchored before it ends so it counts as move-in evidence. |
| 2 | Tenant | **Open as tenant** (switches account by itself) | "The tenant's browser verifies the signature, that the description wasn't edited, and shows the landlord's track record." |
| 3 | Tenant | **Pay into escrow**, then click the transaction's **Etherscan** link in History | "Approval and deposit in one transaction thanks to EIP-2612 permit. Look at the top panel: 1,200 is in the escrow contract, not the landlord's account, and anyone can check it." |
| 4 | Tenant | Evidence → **Sample files: kitchen.jpg** → **Anchor 1 file as move-in** | "The photo stays on my laptop. Only its fingerprint goes on-chain, with a timestamp." |
| 5 | — | While the lease runs out: **Rule checks** → **Run** | "Let's try to break it. Each line is a forbidden call sent to the deployed contract: a stranger releasing money, the tenant filing a claim, the landlord ruling on their own dispute, the owner withdrawing deposits. Every one is refused, with a named error." |
| 6 | Landlord | When the lease has ended: **Act as Landlord** → **Claim 400** (reason filled in). For up to ~12 s after 0:00 the button reads *Confirming the lease end on-chain…*: the contract goes by block time, so wait for the next block | "The lease is over and the landlord has 14 days to claim. Look at the top: the 800 that wasn't claimed jumps to the tenant *immediately*. Only the 400 claimed is still held." |
| 7 | Tenant | **Act as Tenant** → **Sample files:** `kitchen.jpg`, then `kitchen-edited.jpg`. One is **on record**, the other **not on record** | "The edited copy looks identical, but one byte changed, and that's provable." |
| 8 | Tenant | **Accept 100, dispute rest** | "Only the disputed 300 stays locked." |
| 9 | Arbiter | **Act as Arbiter** → **Rule: 200 to tenant** | "The arbiter can only split those 300. They can't take a cent, and their record is public." |
| 10 | Tenant | **Act as Tenant** → **Collect**, then **Passport** | Point at the tenant's wallet counting up by 1,000: "That's the deposit back in the tenant's own wallet, and nobody had to trust the landlord. Both sides also got a soulbound NFT, generated entirely on-chain: a rental history a tenant can show their next landlord." |

If step 5 finishes before the lease ends, open **How it works** and walk through the state machine until the countdown on the lease page reaches 0:00 and turns green.

**About the demo accounts** (someone may ask): "Act as" switches between three ordinary Sepolia accounts that sign in the browser, so there's no wallet pop-up for each step. Any wallet, MetaMask included, works the same way under **Connect wallet**.

**Deadlines** (silence means a full refund; an unanswered claim is accepted; a missing arbiter means 50/50) take 7 to 14 days in real time, so they're not shown live. They're covered by `npm run scenarios`; show its output if asked.

## 3. How it's built (about 2 minutes)

- **Contracts:** `HandbackEscrow` (state machine plus pull payments), `RentalRecord` (ERC-721 + ERC-5192 soulbound, SVG generated in Solidity), a test stablecoin with permit.
- **Standards:** ERC-20, EIP-712, EIP-2612, ERC-721, ERC-5192, ERC-1271.
- **Security:** mapped to the OWASP Smart Contract Top 10 (2026), with attack tests: a reentrancy attacker contract, a fee-on-transfer token, signature replay against another deployment, and an owner trying to take funds.
- **Testing:** 65 tests, including the 8 scenarios from the specification (`npm run scenarios`), a fuzz test of the conservation invariant, and 100% line coverage on the escrow.
- **Specification:** [SPECIFICATION.md](SPECIFICATION.md) follows the course's sample structure: actors, functions, data structures, rules, state machine (also on the *How it works* page), scenarios.
- **Gas:** packed structs, evidence in event logs instead of storage, a transient-storage reentrancy guard, custom errors.
- **Frontend:** React + wagmi/viem. No backend; the lease history is rebuilt from events.

## Likely questions

**"Why do you need a blockchain? Couldn't a bank do escrow?"**
A bank or a government scheme can, but someone has to run and trust the custodian. Here the rules can't be bent by either party or by the operator, and deadlines execute without anyone's permission. The UK scheme is essentially a trusted version of this.

**"What if the crypto price crashes?"**
Deposits are in a stablecoin pegged to a currency, not ETH. The remaining risk is a de-peg; it's listed under limitations.

**"Can't the arbiter be bribed?"**
They can only move money *between* the two parties and only the disputed part, so the maximum damage is bounded. Their rulings and missed deadlines are public and shown before signing. A decentralised juror pool (like Kleros) would be the next step.

**"What stops a bad tenant from making a new wallet?"**
Nothing, and that's honest pseudonymity. But a clean record is valuable, so good tenants keep theirs, and a tenant with *no* history looks the same as a new wallet. Linking to an identity attestation would fix this.

**"Why does the landlord sign off-chain?"**
It's free for the landlord, and the tenant pays gas only once, when they commit money. Nonces, expiry and the EIP-712 domain stop the signature being replayed elsewhere.

**"Why pull payments instead of sending money directly?"**
If one recipient can't receive tokens (for example a blacklisted USDC address or a broken contract), a push payment would block the other party too. With pull payments each side withdraws independently.

**"What does the owner control?"**
Only the token allow-list and pausing *new* leases. The owner can't move, freeze or redirect a deposit, and the contract isn't upgradeable.

**"Why does the arbiter-timeout give 50/50 rather than everything to the tenant?"**
If silence favoured the tenant, a tenant could collude with the arbiter to stall. An even split is the neutral outcome that gives neither side a reason to want the arbiter to disappear.
