// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IRentalRecord, RecordData, Outcome, Role} from "./interfaces/IRentalRecord.sol";

/// @title  HandbackEscrow — trust-minimised rental deposit protection
/// @author Handback
/// @notice Holds a tenant's security deposit so that neither side can take it unilaterally.
///
///         1. The landlord signs a lease offer off-chain (EIP-712) and sends it to the tenant.
///         2. The tenant funds the deposit (stablecoin) — the landlord never holds the money.
///         3. Either party can anchor evidence hashes (move-in photos, receipts) at any time.
///         4. After the lease ends the landlord has CLAIM_WINDOW to claim damages.
///            No claim -> anyone can trigger a full refund to the tenant.
///            The unclaimed part of the deposit is released to the tenant immediately.
///         5. The tenant accepts all, part, or none of the claim within RESPONSE_WINDOW.
///            The accepted part goes to the landlord; the rest becomes "disputed".
///         6. Disputed funds are released by (a) mutual settlement, (b) the arbiter chosen in
///            the lease — who can only split the disputed amount, never take it — or
///            (c) a 50/50 split if the arbiter misses ARBITRATION_WINDOW.
///         7. On closing, both parties receive a soulbound RentalRecord NFT.
///
/// @dev    Design notes
///         - Not upgradeable and no admin path to user funds: the owner can only allow-list
///           tokens and pause the creation of *new* leases. Claims, disputes and withdrawals
///           can never be paused.
///         - Pull payments: every payout is credited to `withdrawable` and claimed with
///           `withdraw`. A recipient that cannot receive tokens (e.g. a USDC-blacklisted
///           address) can never block the other party.
///         - Every state has a deadline, so no deposit can be stuck forever.
contract HandbackEscrow is EIP712, Ownable2Step, Pausable, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------

    enum Status {
        None,
        Active, // deposit held, lease running or waiting for a claim
        Claimed, // landlord filed a claim, waiting for the tenant's answer
        Disputed, // part of the claim is contested, waiting for settlement / arbiter
        Closed // everything paid out
    }

    enum EvidenceKind {
        MoveIn,
        MoveOut,
        Damage,
        Receipt,
        Correspondence,
        Other
    }

    /// @notice What the landlord signs. The tenant submits it with the signature.
    struct LeaseOffer {
        address landlord;
        address tenant;
        address arbiter;
        address token;
        uint128 deposit;
        uint64 endsAt;
        bytes32 agreementHash; // keccak256 of the written rental agreement (PDF)
        uint256 nonce;
        uint64 offerExpiry;
    }

    /// @dev Storage layout is packed: 8 slots per lease.
    struct Lease {
        // slot 0
        address landlord;
        uint40 endsAt;
        uint40 deadline; // deadline of the current phase (Claimed / Disputed)
        Status status;
        Outcome outcome;
        // slot 1
        address tenant;
        uint40 createdAt;
        // slot 2
        address arbiter;
        // slot 3
        address token;
        // slot 4
        uint128 deposit;
        uint128 claimAmount;
        // slot 5
        uint128 disputedAmount;
        uint128 paidToTenant;
        // slot 6
        uint128 paidToLandlord;
        // slot 7
        bytes32 agreementHash;
    }

    /// @dev Offers are stored as `tenantShare + 1` so that 0 means "no offer".
    struct Settlement {
        uint128 landlordOffer;
        uint128 tenantOffer;
    }

    /// @notice Public track record of an arbiter, shown to tenants before they sign.
    struct ArbiterStats {
        uint32 resolved;
        uint32 timedOut;
        uint64 tenantShareBpsSum; // sum of (share awarded to tenant / disputed) in bps
    }

    // ---------------------------------------------------------------------
    // Constants & storage
    // ---------------------------------------------------------------------

    bytes32 public constant LEASE_OFFER_TYPEHASH = keccak256(
        "LeaseOffer(address landlord,address tenant,address arbiter,address token,uint128 deposit,uint64 endsAt,bytes32 agreementHash,uint256 nonce,uint64 offerExpiry)"
    );

    /// @notice Rules are fixed by the protocol, not negotiated by the stronger party.
    uint256 public constant CLAIM_WINDOW = 14 days;
    uint256 public constant RESPONSE_WINDOW = 7 days;
    uint256 public constant ARBITRATION_WINDOW = 14 days;
    uint256 public constant MAX_LEASE_DURATION = 5 * 365 days;
    uint256 public constant MAX_LABEL_LENGTH = 96;
    uint256 public constant MAX_REASON_LENGTH = 500;
    uint256 public constant MAX_EVIDENCE_BATCH = 20;

    IRentalRecord public immutable records;

    uint256 public leaseCount;
    mapping(uint256 leaseId => Lease) private _leases;
    mapping(uint256 leaseId => Settlement) public settlements;
    mapping(address party => uint256[]) private _leasesOf;
    mapping(address landlord => mapping(uint256 nonce => bool)) public nonceUsed;
    mapping(address token => bool) public allowedTokens;
    mapping(address account => mapping(address token => uint256)) public withdrawable;
    mapping(address arbiter => ArbiterStats) public arbiterStats;

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------

    event LeaseCreated(
        uint256 indexed leaseId,
        address indexed landlord,
        address indexed tenant,
        address arbiter,
        address token,
        uint256 deposit,
        uint256 endsAt,
        bytes32 agreementHash
    );
    event OfferCancelled(address indexed landlord, uint256 nonce);
    event EvidenceRecorded(
        uint256 indexed leaseId, address indexed author, EvidenceKind kind, bytes32 contentHash, string label
    );
    event ClaimFiled(uint256 indexed leaseId, uint256 amount, string reason, uint256 releasedToTenant);
    event ClaimAnswered(uint256 indexed leaseId, uint256 accepted, uint256 disputed);
    event SettlementProposed(uint256 indexed leaseId, address indexed by, uint256 tenantShare);
    event DisputeResolved(uint256 indexed leaseId, address indexed arbiter, uint256 toTenant, uint256 toLandlord);
    event LeaseClosed(uint256 indexed leaseId, Outcome outcome, uint256 paidToTenant, uint256 paidToLandlord);
    event Credited(address indexed account, address indexed token, uint256 amount, uint256 indexed leaseId);
    event Withdrawn(address indexed account, address indexed token, uint256 amount);
    event TokenAllowed(address indexed token, bool allowed);

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------

    error NotTenant();
    error NotLandlord();
    error NotArbiter();
    error NotParty();
    error OfferExpired();
    error NonceAlreadyUsed();
    error TokenNotAllowed();
    error ZeroDeposit();
    error InvalidEndDate();
    error InvalidParties();
    error InvalidSignature();
    error UnsupportedToken();
    error WrongStatus(Status expected, Status actual);
    error LeaseNotEnded();
    error ClaimWindowClosed();
    error DeadlinePassed();
    error TooEarly(uint256 availableAt);
    error InvalidAmount();
    error NothingToWithdraw();
    error LabelTooLong();
    error InvalidReason();
    error InvalidEvidenceBatch();
    error EtherNotAccepted();
    error ZeroAddress();
    error LeaseNotFound(uint256 leaseId);

    // ---------------------------------------------------------------------
    // Modifiers
    // ---------------------------------------------------------------------

    /// @dev Every per-lease modifier first checks the lease exists, so a wrong ID always fails with
    ///      the explicit `LeaseNotFound` instead of a confusing role or status error.
    modifier leaseExists(uint256 leaseId) {
        _requireExists(leaseId);
        _;
    }

    modifier onlyStatus(uint256 leaseId, Status expected) {
        _requireExists(leaseId);
        Status actual = _leases[leaseId].status;
        if (actual != expected) revert WrongStatus(expected, actual);
        _;
    }

    modifier onlyLandlord(uint256 leaseId) {
        _requireExists(leaseId);
        if (msg.sender != _leases[leaseId].landlord) revert NotLandlord();
        _;
    }

    modifier onlyTenant(uint256 leaseId) {
        _requireExists(leaseId);
        if (msg.sender != _leases[leaseId].tenant) revert NotTenant();
        _;
    }

    modifier onlyArbiter(uint256 leaseId) {
        _requireExists(leaseId);
        if (msg.sender != _leases[leaseId].arbiter) revert NotArbiter();
        _;
    }

    // ---------------------------------------------------------------------
    // Constructor / admin
    // ---------------------------------------------------------------------

    constructor(IRentalRecord records_, address initialOwner, address[] memory tokens)
        EIP712("Handback", "1")
        Ownable(initialOwner)
    {
        if (address(records_) == address(0)) revert ZeroAddress();
        records = records_;
        for (uint256 i; i < tokens.length; ++i) {
            _setTokenAllowed(tokens[i], true);
        }
    }

    /// @notice Only well-behaved stablecoins are accepted (no fee-on-transfer / rebasing tokens).
    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        _setTokenAllowed(token, allowed);
    }

    /// @notice Emergency brake for *new* leases only. Existing deposits keep flowing.
    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    /// @dev Deposits are ERC-20 only. Reject plain ETH so nobody loses funds by mistake.
    receive() external payable {
        revert EtherNotAccepted();
    }

    fallback() external payable {
        revert EtherNotAccepted();
    }

    // ---------------------------------------------------------------------
    // 1. Opening a lease
    // ---------------------------------------------------------------------

    /// @notice Tenant accepts a signed offer and funds the deposit (requires prior `approve`).
    function createLease(LeaseOffer calldata offer, bytes calldata landlordSig)
        external
        nonReentrant
        whenNotPaused
        returns (uint256 leaseId)
    {
        leaseId = _openLease(offer, landlordSig);
    }

    /// @notice Same as `createLease` but approves via EIP-2612 permit: one transaction total.
    /// @dev The permit is wrapped in try/catch: if someone front-runs it (consuming the
    ///      nonce), the allowance already exists and the lease still opens.
    function createLeaseWithPermit(
        LeaseOffer calldata offer,
        bytes calldata landlordSig,
        uint256 permitDeadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant whenNotPaused returns (uint256 leaseId) {
        if (!allowedTokens[offer.token]) revert TokenNotAllowed();
        try IERC20Permit(offer.token).permit(msg.sender, address(this), offer.deposit, permitDeadline, v, r, s) {}
            catch {}
        leaseId = _openLease(offer, landlordSig);
    }

    /// @notice Landlord withdraws an offer they already signed and shared.
    function cancelOffer(uint256 nonce) external {
        if (nonceUsed[msg.sender][nonce]) revert NonceAlreadyUsed();
        nonceUsed[msg.sender][nonce] = true;
        emit OfferCancelled(msg.sender, nonce);
    }

    function _openLease(LeaseOffer calldata o, bytes calldata landlordSig) private returns (uint256 leaseId) {
        // --- checks ---
        if (msg.sender != o.tenant) revert NotTenant();
        if (block.timestamp > o.offerExpiry) revert OfferExpired();
        if (nonceUsed[o.landlord][o.nonce]) revert NonceAlreadyUsed();
        if (!allowedTokens[o.token]) revert TokenNotAllowed();
        if (o.deposit == 0) revert ZeroDeposit();
        if (o.endsAt <= block.timestamp || o.endsAt > block.timestamp + MAX_LEASE_DURATION) {
            revert InvalidEndDate();
        }
        if (
            o.landlord == address(0) || o.arbiter == address(0) || o.landlord == o.tenant
                || o.arbiter == o.landlord || o.arbiter == o.tenant
        ) revert InvalidParties();
        if (!SignatureChecker.isValidSignatureNow(o.landlord, hashOffer(o), landlordSig)) {
            revert InvalidSignature();
        }

        // --- effects ---
        nonceUsed[o.landlord][o.nonce] = true; // replay protection
        unchecked {
            leaseId = ++leaseCount;
        }
        Lease storage l = _leases[leaseId];
        l.landlord = o.landlord;
        l.endsAt = uint40(o.endsAt); // bounded by MAX_LEASE_DURATION check above
        l.status = Status.Active;
        l.tenant = o.tenant;
        l.createdAt = uint40(block.timestamp);
        l.arbiter = o.arbiter;
        l.token = o.token;
        l.deposit = o.deposit;
        l.agreementHash = o.agreementHash;

        _leasesOf[o.landlord].push(leaseId);
        _leasesOf[o.tenant].push(leaseId);
        _leasesOf[o.arbiter].push(leaseId);

        emit LeaseCreated(
            leaseId, o.landlord, o.tenant, o.arbiter, o.token, o.deposit, o.endsAt, o.agreementHash
        );

        // --- interactions ---
        IERC20 token = IERC20(o.token);
        uint256 balanceBefore = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), o.deposit);
        // Defence in depth against fee-on-transfer / rebasing tokens slipping into the allow-list.
        if (token.balanceOf(address(this)) - balanceBefore != o.deposit) revert UnsupportedToken();
    }

    // ---------------------------------------------------------------------
    // 2. Evidence
    // ---------------------------------------------------------------------

    /// @notice Anchor the hashes of files (photos, videos, receipts). The files themselves stay
    ///         off-chain and private; anyone holding one can later prove it is unchanged.
    /// @dev    Batched so a whole move-in inspection is one transaction. Hashes live in the
    ///         event log only: far cheaper than contract storage and still permanent.
    function recordEvidence(
        uint256 leaseId,
        EvidenceKind kind,
        bytes32[] calldata contentHashes,
        string[] calldata labels
    ) external leaseExists(leaseId) {
        Lease storage l = _leases[leaseId];
        if (msg.sender != l.landlord && msg.sender != l.tenant && msg.sender != l.arbiter) revert NotParty();
        uint256 n = contentHashes.length;
        if (n == 0 || n > MAX_EVIDENCE_BATCH || labels.length != n) revert InvalidEvidenceBatch();
        for (uint256 i; i < n; ++i) {
            if (bytes(labels[i]).length > MAX_LABEL_LENGTH) revert LabelTooLong();
            emit EvidenceRecorded(leaseId, msg.sender, kind, contentHashes[i], labels[i]);
        }
    }

    // ---------------------------------------------------------------------
    // 3. Move-out: claim or release
    // ---------------------------------------------------------------------

    /// @notice Landlord returns everything that is still held to the tenant.
    ///         Can be used during the lease, or to withdraw a claim before the tenant answers.
    function releaseDeposit(uint256 leaseId) external onlyLandlord(leaseId) {
        Lease storage l = _leases[leaseId];
        if (l.status != Status.Active && l.status != Status.Claimed) revert WrongStatus(Status.Active, l.status);
        _payTenant(leaseId, l.deposit - l.paidToTenant);
        _close(leaseId, Outcome.ReleasedByLandlord);
    }

    /// @notice Landlord claims `amount` for damages, with a written reason the tenant can read.
    ///         Everything not claimed is released to the tenant immediately.
    function fileClaim(uint256 leaseId, uint128 amount, string calldata reason)
        external
        onlyLandlord(leaseId)
        onlyStatus(leaseId, Status.Active)
    {
        Lease storage l = _leases[leaseId];
        if (block.timestamp < l.endsAt) revert LeaseNotEnded();
        if (block.timestamp >= uint256(l.endsAt) + CLAIM_WINDOW) revert ClaimWindowClosed();
        if (amount == 0 || amount > l.deposit) revert InvalidAmount();
        if (bytes(reason).length == 0 || bytes(reason).length > MAX_REASON_LENGTH) revert InvalidReason();

        uint128 released = l.deposit - amount;
        l.claimAmount = amount;
        l.status = Status.Claimed;
        l.deadline = uint40(block.timestamp + RESPONSE_WINDOW);

        if (released > 0) _payTenant(leaseId, released);
        emit ClaimFiled(leaseId, amount, reason, released);
    }

    /// @notice Tenant accepts `accepted` of the claim (0..claimAmount). The rest is disputed.
    function respondToClaim(uint256 leaseId, uint128 accepted)
        external
        onlyTenant(leaseId)
        onlyStatus(leaseId, Status.Claimed)
    {
        Lease storage l = _leases[leaseId];
        if (block.timestamp >= l.deadline) revert DeadlinePassed();
        if (accepted > l.claimAmount) revert InvalidAmount();

        uint128 disputed = l.claimAmount - accepted;
        if (accepted > 0) _payLandlord(leaseId, accepted);
        emit ClaimAnswered(leaseId, accepted, disputed);

        if (disputed == 0) {
            _close(leaseId, Outcome.ClaimAccepted);
        } else {
            l.disputedAmount = disputed;
            l.status = Status.Disputed;
            l.deadline = uint40(block.timestamp + ARBITRATION_WINDOW);
        }
    }

    // ---------------------------------------------------------------------
    // 4. Disputes
    // ---------------------------------------------------------------------

    /// @notice Propose how much of the disputed amount goes to the tenant. When both sides
    ///         propose the same number it executes. Conceding everything executes instantly
    ///         (landlord offering the full amount, or tenant offering 0).
    function proposeSettlement(uint256 leaseId, uint128 tenantShare)
        external
        onlyStatus(leaseId, Status.Disputed)
    {
        Lease storage l = _leases[leaseId];
        if (tenantShare > l.disputedAmount) revert InvalidAmount();
        Settlement storage s = settlements[leaseId];
        uint128 encoded = tenantShare + 1;

        bool agreed;
        if (msg.sender == l.landlord) {
            s.landlordOffer = encoded;
            agreed = tenantShare == l.disputedAmount || s.tenantOffer == encoded;
        } else if (msg.sender == l.tenant) {
            s.tenantOffer = encoded;
            agreed = tenantShare == 0 || s.landlordOffer == encoded;
        } else {
            revert NotParty();
        }
        emit SettlementProposed(leaseId, msg.sender, tenantShare);

        if (agreed) _splitDisputed(leaseId, tenantShare, Outcome.Settled);
    }

    /// @notice The arbiter decides how the disputed amount is split. The arbiter can never
    ///         receive funds and cannot touch anything outside the disputed amount.
    function resolveDispute(uint256 leaseId, uint128 toTenant)
        external
        onlyArbiter(leaseId)
        onlyStatus(leaseId, Status.Disputed)
    {
        Lease storage l = _leases[leaseId];
        if (block.timestamp >= l.deadline) revert DeadlinePassed();
        if (toTenant > l.disputedAmount) revert InvalidAmount();

        ArbiterStats storage st = arbiterStats[msg.sender];
        unchecked {
            st.resolved += 1;
            st.tenantShareBpsSum += uint64((uint256(toTenant) * 10_000) / l.disputedAmount);
        }
        emit DisputeResolved(leaseId, msg.sender, toTenant, l.disputedAmount - toTenant);
        _splitDisputed(leaseId, toTenant, Outcome.Arbitrated);
    }

    // ---------------------------------------------------------------------
    // 5. Deadlines — callable by anyone, so no deposit can ever be stuck
    // ---------------------------------------------------------------------

    function finalize(uint256 leaseId) external leaseExists(leaseId) {
        Lease storage l = _leases[leaseId];
        Status status = l.status;

        if (status == Status.Active) {
            // Landlord never filed a claim -> full refund (burden of proof is on the landlord).
            uint256 availableAt = uint256(l.endsAt) + CLAIM_WINDOW;
            if (block.timestamp < availableAt) revert TooEarly(availableAt);
            _payTenant(leaseId, l.deposit - l.paidToTenant);
            _close(leaseId, Outcome.NoClaimFiled);
        } else if (status == Status.Claimed) {
            // Tenant never answered -> the claim stands.
            if (block.timestamp < l.deadline) revert TooEarly(l.deadline);
            _payLandlord(leaseId, l.claimAmount);
            _close(leaseId, Outcome.ClaimUncontested);
        } else if (status == Status.Disputed) {
            // Arbiter missed the deadline -> split evenly; odd unit goes to the tenant.
            if (block.timestamp < l.deadline) revert TooEarly(l.deadline);
            unchecked {
                arbiterStats[l.arbiter].timedOut += 1;
            }
            _splitDisputed(leaseId, l.disputedAmount - l.disputedAmount / 2, Outcome.ArbiterTimeout);
        } else {
            revert WrongStatus(Status.Active, status);
        }
    }

    // ---------------------------------------------------------------------
    // 6. Withdrawals (pull payments)
    // ---------------------------------------------------------------------

    function withdraw(address token) external nonReentrant {
        uint256 amount = withdrawable[msg.sender][token];
        if (amount == 0) revert NothingToWithdraw();
        withdrawable[msg.sender][token] = 0; // effects before interaction
        emit Withdrawn(msg.sender, token, amount);
        IERC20(token).safeTransfer(msg.sender, amount);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @notice Full state of a lease: parties, token, amounts, status, deadline and outcome.
    ///         Reverts with `LeaseNotFound` for an ID that was never opened.
    function getLease(uint256 leaseId) external view leaseExists(leaseId) returns (Lease memory) {
        return _leases[leaseId];
    }

    function leasesOf(address party) external view returns (uint256[] memory) {
        return _leasesOf[party];
    }

    /// @notice EIP-712 digest the landlord signs. Exposed so off-chain tools can verify offers.
    function hashOffer(LeaseOffer calldata o) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    LEASE_OFFER_TYPEHASH,
                    o.landlord,
                    o.tenant,
                    o.arbiter,
                    o.token,
                    o.deposit,
                    o.endsAt,
                    o.agreementHash,
                    o.nonce,
                    o.offerExpiry
                )
            )
        );
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _requireExists(uint256 leaseId) private view {
        if (_leases[leaseId].status == Status.None) revert LeaseNotFound(leaseId);
    }

    function _setTokenAllowed(address token, bool allowed) private {
        if (token == address(0)) revert ZeroAddress();
        allowedTokens[token] = allowed;
        emit TokenAllowed(token, allowed);
    }

    function _splitDisputed(uint256 leaseId, uint128 toTenant, Outcome outcome) private {
        Lease storage l = _leases[leaseId];
        uint128 toLandlord = l.disputedAmount - toTenant;
        if (toTenant > 0) _payTenant(leaseId, toTenant);
        if (toLandlord > 0) _payLandlord(leaseId, toLandlord);
        _close(leaseId, outcome);
    }

    function _payTenant(uint256 leaseId, uint128 amount) private {
        Lease storage l = _leases[leaseId];
        l.paidToTenant += amount;
        _credit(l.tenant, l.token, amount, leaseId);
    }

    function _payLandlord(uint256 leaseId, uint128 amount) private {
        Lease storage l = _leases[leaseId];
        l.paidToLandlord += amount;
        _credit(l.landlord, l.token, amount, leaseId);
    }

    function _credit(address account, address token, uint256 amount, uint256 leaseId) private {
        withdrawable[account][token] += amount;
        emit Credited(account, token, amount, leaseId);
    }

    function _close(uint256 leaseId, Outcome outcome) private {
        Lease storage l = _leases[leaseId];
        // Core invariant: every unit of the deposit is accounted for, exactly once.
        assert(uint256(l.paidToTenant) + l.paidToLandlord == l.deposit);

        l.status = Status.Closed;
        l.outcome = outcome;
        l.deadline = 0;
        delete settlements[leaseId];
        emit LeaseClosed(leaseId, outcome, l.paidToTenant, l.paidToLandlord);

        // Trusted, immutable contract deployed alongside this one; no callbacks on mint.
        RecordData memory data = RecordData({
            leaseId: uint64(leaseId),
            closedAt: uint40(block.timestamp),
            role: Role.Tenant,
            outcome: outcome,
            counterparty: l.landlord,
            token: l.token,
            deposit: l.deposit,
            returnedToTenant: l.paidToTenant
        });
        records.mint(l.tenant, data);
        data.role = Role.Landlord;
        data.counterparty = l.tenant;
        records.mint(l.landlord, data);
    }
}
