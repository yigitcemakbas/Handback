# Presentation guide

A suggested 8–10 minute structure: about 2 minutes of problem, 5 of live demo and 2 of "how it's built", then questions.

## Before class (10 minutes, do it at home first)

1. `cd contracts && npm run node`: leave it running.
2. Second terminal: `cd contracts && npm run deploy:local && npm run seed:local`
3. Third terminal: `cd app && npm run dev`, then open http://localhost:5173
4. Click **Act as → Landlord** in the presenter bar and check the dashboard loads.
5. Prepare two image files on the desktop (e.g. `kitchen.jpg`, plus `kitchen-edited.jpg`, a copy with one pixel changed) for the evidence demo.
6. Zoom the browser to about 125% so the room can read it.

If anything breaks mid-demo: stop the node, then repeat steps 1–2 (30 seconds).

## 1. The problem (about 2 minutes, no slides needed)

- "Who here has rented a flat? Who got their full deposit back?"
- When you pay a deposit, the landlord holds the money **and** decides whether you get it back. Your only remedy is a court.
- The UK made deposit-protection schemes mandatory in 2007 because this was so widespread. Most countries have nothing like it.
- The blockchain angle: the real problem isn't damage assessment, it's **custody, deadlines and evidence**. Those are exactly the things a smart contract does well.

## 2. Live demo (about 5 minutes)

| Step | Act as | Do | Say |
| --- | --- | --- | --- |
| 1 | Landlord | **New offer** → property, deposit 1,200 → **Sign offer** | "No gas. The landlord just signs the terms with EIP-712, and this link is the whole offer." |
| 2 | Tenant | Open the link (**Preview as tenant**) | "The tenant's browser verifies the signature, that the description wasn't edited, and shows the landlord's and arbiter's track records." |
| 3 | Tenant | **Pay into escrow** | "Approval and deposit in one transaction thanks to EIP-2612 permit. The money is now in the contract, not the landlord's account." |
| 4 | Tenant | Evidence locker → drop `kitchen.jpg` → **Anchor** | "Only the hash goes on-chain. The photo stays private." |
| 5 | — | Presenter bar → **+1 year** | "Fast-forward to the end of the lease." |
| 6 | Landlord | Claim 400, reason "Oven door cracked" | "Watch the bar: the 800 that wasn't claimed goes back to the tenant *immediately*." |
| 7 | Tenant | Verify a file: drop `kitchen-edited.jpg` → **No match**, then `kitchen.jpg` → **Matches** | "If someone edits a photo afterwards, it's provable." |
| 8 | Tenant | Accept 100, dispute 300 | "Only the disputed 300 stays locked." |
| 9 | Arbiter | Rule 200 to the tenant | "The arbiter can only split those 300. They can't take a cent, and their record is public." |
| 10 | Tenant | **Withdraw**, then **Passport** | "Both sides got a soulbound NFT, generated entirely on-chain: a rental history a tenant can show their next landlord." |
| 11 | — | Back to the lease → **Rule checks** → **Run rule checks** | "Now let's try to break it. Each line is a forbidden call sent to the real contract: a stranger releasing money, the landlord ruling on their own dispute, the owner withdrawing deposits, a lease that doesn't exist. Every one is refused, with a named error." |

Optional, if time allows: create a second lease and press **+14 days** twice without the landlord claiming, then **Finalize** → "Silence means a full refund, and anyone can trigger it."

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
