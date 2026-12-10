import { StateMachine } from "../components/StateMachine";
import { PageHead } from "../components/ui";

/** The rules in brief, plus the state machine the contract enforces. */
export function How() {
  return (
    <>
      <PageHead title="How it works" sub="Every stage has a deadline and a default outcome, so no money can get stuck." />

      <section className="panel">
        <h2>Rules</h2>
        <ol style={{ margin: 0, paddingLeft: 20 }}>
          <li>The landlord signs an offer off-chain. The tenant pays the deposit into the escrow contract.</li>
          <li>Either side can anchor evidence fingerprints during the lease.</li>
          <li>After the lease ends the landlord has 14 days to claim damages. No claim means a full refund.</li>
          <li>The tenant has 7 days to accept, partly accept or dispute. Unclaimed and accepted amounts pay out at once.</li>
          <li>The arbiter splits only the disputed part and can't keep any. No ruling in 14 days means 50/50.</li>
          <li>When a lease closes, both sides get a soulbound rental record.</li>
        </ol>
      </section>

      <section className="panel">
        <h2>Lifecycle</h2>
        <StateMachine />
      </section>
    </>
  );
}
