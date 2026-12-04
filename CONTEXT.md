# EVO Admissions CRM

EVO Admissions CRM coordinates admissions leads, student operations, and
operator follow-up for EVO Admissions. This glossary pins down the language for
converging the historical V1 runtime, the proved V2 business engine and the V3
product surface into one managed-Supabase production successor.

## Workspace context

The local `01_Projects/EVO/` parent organizes two independent repositories:
this public CRM source and the private `evoadmissions-website` marketing site.
Shared company/brand navigation lives in the separate private
[EVO metadata repository](https://github.com/izzhackt/EVO). Its context is useful
for cross-product work, but it is not another business database, runtime or
build dependency. This glossary, the launch plan, ADRs and `DESIGN.md` remain
the product-specific authority. The CRM stays independently cloneable/testable;
its required logo, fonts, document template and logobook test input stay local.
Confidential corporate originals and the local source registry are outside
versioned product context in ignored `EVO/Компания/`. Raw knowledge archives and
secrets retain their existing separate storage boundaries.

## Product authority

The active contract is [`docs/EVO_LAUNCH_PLAN.md`](docs/EVO_LAUNCH_PLAN.md)
together with
[`ADR 0037`](docs/adr/0037-use-only-self-hosted-supabase.md) (supersedes ADR 0024),
[`ADR 0027`](docs/adr/0027-promote-v3-to-the-single-product-surface-on-managed-supabase.md),
parent issue `#543`, completed integration sequence `#594` through `#600`, active
sequence `#551` through `#553`, and the latest append-only entry in
[`docs/PLAN_CHANGES.md`](docs/PLAN_CHANGES.md). As of 2026-09-06, V3 is the sole
authenticated product surface over the ready-made managed Supabase foundation
and the proved server-side CRM workflows. The target has one canonical Supabase
Postgres model, real staff identity, private files, one UI and one runtime;
V1/V2 are historical and rollback inputs, not parallel products. The accepted
2026-09-17 domain cutover uses `https://crm.evoadmissions.com` for staff and
`https://app.evoadmissions.com` for Students over that same app. This supersedes
custom-domain deferral; the launch-plan receipt and
[domain runbook](deploy/README.md) record exact release and live verification.
Real Student sign-in and email delivery are not claimed. Preserve public Host,
host-only cookies and audience-specific exact callbacks; do not introduce a
shared wildcard session or second runtime. After this accepted cutover, the old
sslip hostname is only a GET navigation redirect, not an active app origin;
auth POSTs must not be redirected.

The completed U2 contract is
recorded in
[`docs/platform/u2-canonical-client-lead.md`](docs/platform/u2-canonical-client-lead.md),
the completed U3 contract is recorded in
[`docs/platform/u3-receive-only-sales-queue.md`](docs/platform/u3-receive-only-sales-queue.md),
the completed U4 contract is recorded in
[`docs/platform/u4-sales-qualification-owner-next-action.md`](docs/platform/u4-sales-qualification-owner-next-action.md),
the completed U5 gate contract is recorded in
[`docs/platform/u5-contract-first-payment-gate.md`](docs/platform/u5-contract-first-payment-gate.md),
the completed U6 handoff contract is recorded in
[`docs/platform/u6-sales-admissions-handoff.md`](docs/platform/u6-sales-admissions-handoff.md),
the completed historical U7 canonical case workspace contract is recorded in
[`docs/platform/u7-admissions-case-workspace.md`](docs/platform/u7-admissions-case-workspace.md),
and the completed U1 authority/evidence boundary remains in
[`docs/platform/u1-unified-staff-access.md`](docs/platform/u1-unified-staff-access.md).
Lead Agent, CRM, and Inbox name internal capabilities or current deployment
contours; they are not separate target products, user applications, or data
authorities. ADR 0018 remains historical current-state evidence only; ADR 0019
is superseded where it authorizes autonomous replies or canonical amoCRM
context. ADR 0015 remains historical evidence for how the repository adopted a
single migration authority before the V2 reset; it no longer defines the
runtime target for new implementation work.
The lead-agent and EVO Inbox runtimes were removed from the repository on
2026-11-02 (final tree under git tag `archive/lead-agent-and-inbox-2026-11-02`).
Companion-era terms below are kept only as history of those runtimes. They are
not target architecture, permanent compatibility contracts, or a second source
of truth.

## Language

Current follow-up (2026-09-09):
[`Student Portal and China/Malaysia Admissions`](docs/design/v3/student-admissions-run-plan.md)
extends these existing authorities. Personal assessment results are not part of
the staff case record. [`DESIGN.md`](DESIGN.md) governs the shared light EVO UI.

**Production EVO Successor**:
The single EVO Admissions CRM that carries the V3 staff experience and proved
business workflows onto the managed Supabase foundation retained from V1.
After cutover, V1 and V2 are historical release labels rather than active
products, and the former V3 feature branch is ordinary repository history.
_Avoid_: parallel V1/V2, third CRM, compatibility product

**Managed Supabase Foundation**:
The dedicated EVO managed service that owns canonical operational data, staff
identity, private files and the live update capabilities the product actually
needs.
_Avoid_: secondary database, self-hosted replacement, Supabase fallback

**Controlled Runtime Retirement**:
Removal of a superseded active runtime only after its successor has passed
migration, recovery and real workflow proof. Historical migrations, decisions,
evidence and rollback material remain preserved.
_Avoid_: delete-first cleanup, permanent coexistence, silent fallback

**V2 Product-First Local Contour**:
The completed historical non-production environment used to prove the main CRM workflow
on real local PostgreSQL, Drizzle migrations, private document bytes and the
actual browser. It was not public and did not prove production readiness. It
does not ingest or migrate a broad customer dataset; bounded provider
acceptance may use only the minimum authorized context from one existing real
conversation/case.
_Avoid_: production candidate, managed acceptance, pilot environment

**Private V2 Provider Operation**:
An explicit server-authorized action from the private V2 app to an existing
connected provider under #463-#467. It is correlated to canonical PostgreSQL
state and may call Gemini, send final reviewed WhatsApp text or update amoCRM.
It is not a V1 deployment action, autonomous worker or production cutover.
_Avoid_: background automation, provider demo, V1 sender

**Human-Reviewed WhatsApp Send**:
One explicit staff command on a conversation currently owned by the effective
role. The final text may be staff-authored or accepted/edited from Gemini, but
the model cannot invoke the send. PostgreSQL records the intent before WAHA;
ambiguous results are reconciled instead of blindly resent.
_Avoid_: AI reply, broadcast, retry-until-success

**Supabase-Authoritative amoCRM Integration**:
The production-successor target: managed Supabase Postgres owns the business state and durable
command identity while amoCRM receives explicit create/update/link,
pipeline/status, responsible-user, note and tag operations. Provider IDs and
read-back are bindings/evidence, not a second source of truth.
_Avoid_: amoCRM master record, dual-write authority, legacy writer fallback

**Supabase Staff Identity**:
A real Supabase Auth user linked to one active EVO staff profile, organization
membership and live assignments to published shared role bundles. Legacy database
role names do not decide scoped staff authority. Admin may preview Sales or
Admissions presentation without changing the underlying identity or authority.
_Avoid_: local role selector, client-only role, development-gate fallback

**Historical Development Access Profile**:
One of the three technical role selectors used by the completed local V2
product-validation contour through its two-field server-side development gate.
It was not a staff account or verified identity and is not an active successor
runtime path.
_Avoid_: current staff identity, production authentication, compatibility path

**Historical First Live Rollout**:
The first production proof that one controlled real inbound WhatsApp message can travel through the admissions lead path and become visible to staff. It is not a full automation launch.
_Avoid_: launch, go-live, full rollout

**Historical Receive-Only Rollout**:
A rollout mode where inbound messages may be captured, resolved, and shown to staff, but the system must not send WhatsApp replies.
_Avoid_: passive mode, demo mode

**Historical Dedicated Test Number**:
An EVO-controlled sanitized sender number used to prove the live message path
into the single production `evo-inbox` number without exposing a personal,
customer, or primary admissions sender. It is not a second production WAHA
session.
_Avoid_: personal number, customer number, second production WAHA session

**Test Lead**:
A controlled canonical EVO lead used for authorized acceptance and clearly
marked so staff can identify it as test data. A linked amoCRM identifier may be
read or imported, but stage one does not create or update an amoCRM record.
_Avoid_: fake lead, mock lead

**Operator UI**:
The single EVO Platform staff interface where operators inspect admissions
conversations, admissions state, and follow-up context across internal modules.
_Avoid_: dashboard, admin panel

**Companion WAHA CRM App**:
Historical name for the separately deployed Inbox runtime. Its useful messaging
capabilities move behind the unified EVO UI and role model; the runtime is not
a separately marketed, separately entered, or permanent target application.
_Avoid_: second product, permanent companion, parallel operator UI

**Companion Data Store**:
Historical Supabase model used by the separately deployed Inbox runtime. It is
not a second target authority and must not receive new dual-write or fallback
behavior; accepted Platform data lives in the canonical Platform schemas.
_Avoid_: second operational authority, compatibility database

**Managed Companion Data Store**:
Historical name for the managed Supabase project used during the companion
phase. The target uses the one approved Platform Supabase project for Postgres,
Auth, Storage, and appropriate Realtime/Edge Function capabilities.
_Avoid_: second Platform project, self-hosted replacement, local database

**Companion Inbox Domain**:
The historical public hostname `inbox.evoadmissions.com`. It is a cutover and
retirement concern, not a permanent second product entry point; staff target the
single EVO Platform entry and unified UI.
_Avoid_: permanent second login, independent product domain

**Companion WAHA Session**:
The single first-launch WAHA session used by the Companion WAHA CRM App: `evo-inbox`.
_Avoid_: multi-session launch, primary CRM session

**Companion AI Assistant**:
The Companion WAHA CRM App's current AI reply system for draft replies,
legacy configurable auto-reply surfaces, handoff, and knowledge-base grounding.
It is companion-era context, not authority for the Platform's gated autonomous
inbound-reply lane.
_Avoid_: lead-agent, external bot brain

**Identity Source of Truth**:
EVO/Supabase, which owns the canonical client, lead, responsible staff, stage,
next action and deadline. amoCRM is a temporary read/import adapter; its
identifiers remain provenance, not operational authority.
SQLite, mocks, inferred identity, hardcoded IDs and silent fallback remain
prohibited.
_Avoid_: amoCRM master record, duplicate identity, second product CRM

**Shadow Record**:
A historical term for a local copy of external fields. New EVO work stores a
canonical Supabase record plus explicit external identifiers and provenance;
it does not create a permanently synchronized shadow authority.
_Avoid_: canonical external copy, dual-write record

**Companion amoCRM Resolution**:
Historical companion behavior that found or created amoCRM identity before
local persistence. It is superseded by canonical EVO identity resolution and
stage-one read/import-only amoCRM access.
_Avoid_: current identity contract, pipeline mirror

**Draft Review**:
An AI-generated suggested reply or next-step note that staff may inspect, without automatic WhatsApp sending.
_Avoid_: autoreply, bot response

**Draft-Only AI Mode**:
A mode where AI may generate a suggested reply, but a staff member must review,
edit if needed, and explicitly accept or reject it. The receive-only stage does
not send the accepted draft. AI never owns a consequential state change.
_Avoid_: passive bot, silent auto-reply, send authorization

**Rolling 24-Hour Service Window**:
Historical transport-policy term retained for evidence review. It grants no
send authority under #376; the first live stage is receive-only.
_Avoid_: campaign window, follow-up permission, current send authorization

**Bounded Autonomous Inbound Reply**:
A superseded ADR 0019 concept. AI is advisory and human-reviewed under ADR
0020; no autonomous WhatsApp reply is authorized.
_Avoid_: current capability, bot campaign, model-direct send

**Deterministic EVO Send Gate**:
Historical repository evidence for a disabled send path. It grants no current
runtime or rollout authority; any later external-write stage needs a new owner
decision and rollback contract.
_Avoid_: current send authority, model approval, prompt-only safety

**Autonomy Pause**:
A historical state from the superseded autonomous-reply lane. The active v1
contract has no autonomy to resume.
_Avoid_: current workflow control, silent resume

**Media-Only Inbound**:
A valid inbound customer event with media but no usable text. It must be
persisted, projected for the Operator UI and handed to a person; missing text is
not a reason to terminally consume it. Autonomous media understanding requires a
separate approval.
_Avoid_: empty message, ignored webhook, successful no-op

**Historical Read-Mostly amoCRM Adapter**:
The completed pre-#466 boundary that reads/imports verified external contact,
lead, responsible-user and stage values plus permitted references. EVO records
their provenance and remains canonical. It performs no provider write,
inferred mapping, name-based identity match or silent fallback. ADR 0023
supersedes this as the active target only when #466 proves and replaces it.
_Avoid_: current write path, stage authority, permanent compatibility adapter

**Companion First Launch Surface**:
Historical separate-product scope. Useful messaging capability may be rebuilt
inside the unified UI only through U3/U9; manual send is not part of stage one.
_Avoid_: current product surface, broadcast launch

**Companion Production Proof**:
Historical proof contract superseded by U12. Current acceptance uses the one
EVO product, canonical Supabase identity and receive-only WhatsApp, with no
amoCRM write and no manual or automatic reply.
_Avoid_: current acceptance, outbound proof

**Full EVO Inbox Redesign**:
The redesign of all retained Companion WAHA CRM App surfaces around EVO admissions work, rather than a light rename of WACRM.
_Avoid_: light rebrand, template skin

**Historical Unified EVO Platform (V1)**:
The one EVO Admissions product: a single entry point and accepted UI shell for
staff and the Student Portal, one Supabase Auth/RBAC organization model, one
cross-module workflow, and one logical operational data model. CRM/admissions,
Inbox/communications, and Lead Agent/orchestration are modules inside this
product. One dedicated Supabase production project supplies canonical Postgres,
Auth, private Storage, and appropriate Realtime and Edge Functions; isolated
local, staging, and preview environments remain physically separate. WAHA,
amoCRM, and approved AI providers are boundary adapters. Current separate
runtimes may remain only until a controlled cutover proves the unified path;
they do not justify SQLite reintroduction, dual reads/writes, fallback UI, or
permanent compatibility layers.
_Avoid_: renamed companion app, three products, dual backend, shared production-and-test database

**Platform Business Role**:
A reusable set of employee rights: Admin, Sales Manager, Sales, Admissions
Manager or Admissions. Heads oversee their department; ordinary staff work with
assigned records. Admin and Sales Manager confirm contracts/payments; Marketing
and Accountant are dormant future roles.
_Avoid_: per-person permission copies, shared administrator login, job-title permission

**Staff Direction**:
An employee's admissions responsibility, independent of role, such as China,
Malaysia, Europe or UAE. The Admissions head oversees all directions.
_Avoid_: country-specific permission role, job-title permission

**Admin Assignment**:
The audited assignment or reassignment of a student's Curator by Admin or an
authorized Admissions head within the permitted department. Initial selection
also belongs to the atomic new-sale handoff; it is not a general reassignment
grant for Sales. Only Admin may create, invite or block staff accounts.
_Avoid_: client profile update, silent reassignment

**Sales-to-Curator Handoff**:
The accountable transfer of a new sale to its selected curator, creating or
reusing one Student Case and starter work. New report entries transfer immediately;
contract/payment confirmations remain separate truthful facts. Historical report
rows do not imply a new handoff.
_Avoid_: payment inferred from report totals, duplicate student, historical backfill

**Root WhatsApp Interim Scope**:
Historical containment rule for the root CRM's existing SQLite `wa_*`
shadow surface before unified communications. Admin sees all. Responsible Sales
has full access to a linked lead or pending case; after handoff that Sales user
sees only a safe case summary. The assigned Curator has full access to the
active/closed case conversation. Unrelated staff, Finance, Student and
unlinked/indirect-case/conflicting-link/broken-link/ownerless non-Admin access
fail closed. Lead-only Sales access requires both the conversation and lead to
have no case link. Because this temporary rule reads the local shadow
`leads.manager_id`, Sales cannot select or change that ownership field: a
Sales-created local lead is forced to the authenticated Sales user, a Sales
profile update preserves its existing owner and applies only to an already
owned lead, and only Admin may select or reassign the temporary local owner to
an active Sales account.
This is containment, not proof of EVO Inbox, WAHA, amoCRM or unified-history
integration. It must not be extended into a compatibility layer; the unified
Supabase communications module replaces this contour through a separately
authorized cutover.
_Avoid_: unified Inbox, provider proof, canonical conversation ownership

**Unified Frontend Contract**:
The accepted Claude Design root frontend shipped in PRs #64, #71 and #72. It is
the sole product UI contract for the Platform path. Platform work must wire this
UI through repository/session seams rather than replace it or introduce a
parallel or fallback Inbox-derived UI.
_Avoid_: second operator UI, replacement prototype, dual frontend

**Unified Platform Data Store**:
The target dedicated Supabase foundation for canonical EVO operational records,
including client, lead, stage, responsible staff, next action and deadline,
with RLS and audit controls. The pilot is net-new; approved exceptional imports
carry provenance and never create a live compatibility path. Broad legacy
migration is post-pilot work. SQLite runtime restoration, dual-read, dual-write
and compatibility bridges remain prohibited.
_Avoid_: companion-only database, external canonical CRM, SQLite fallback

**Canonical Supabase Migration Source**:
The root `supabase/` directory established by P2A as the only repository
authority for the byte-identical legacy 001–039 chain and every later Platform
migration. The old companion path becomes a pointer, never a second writable
copy. Merged migrations are immutable; corrections use a new number.
_Avoid_: duplicated migration tree, edited applied migration

**Platform Schema Boundary**:
`platform` is the canonical browser-exposed Platform schema with explicit
grants and RLS on every table. `platform_private` is backend-only and absent
from the Data API. Historical `public` Inbox objects may remain only as frozen
migration history until an authorized retirement migration removes them; no new
Platform behavior, dual-write, fallback, or compatibility contract may depend
on them. Browser actors also have no direct queue-internal access.
_Avoid_: new Platform tables in public, browser-accessible private helpers, legacy-schema fallback

**Legacy Inbox Role**:
One of the companion-era `owner`, `admin`, `agent`, or `viewer` roles. It has
no implicit mapping to a Platform Business Role. A legacy signup may create
legacy Inbox account/profile rows but does not create Platform organization
membership or business authority.
_Avoid_: automatic role migration, signup-implies-Platform-access

**Thin Messaging Slice**:
A historical pre-#376 sequence. The current first product slices are U1-U4:
one login/roles, canonical client/lead and receive-only communications inside
the unified Sales workflow. Manual or autonomous send is not included.
_Avoid_: current execution block, duplicate CRM, autonomous outbound

**P5A WAHA Ingress**:
The merged receive-only boundary that verifies signed WAHA events, persists raw
evidence before processing and enqueues pointer-only durable work. It is disabled
by default and is repository evidence, not real-provider proof.
_Avoid_: projected conversation, AI reply, provider cutover

**P5B WAHA Receive/Project Worker**:
The not-yet-merged private worker that claims verified inbound WAHA work and
projects operator-visible conversation/message state. It does not call Gemini or
send through WAHA. Valid media-only input must project and hand off rather than
be terminally consumed.
_Avoid_: autonomous-send worker, merged capability, provider proof

**Unified WAHA Session**:
The target single private WAHA transport session for active V3 is the already
connected sales session `crm_primary`, read-only verified `WORKING` with an
identity on 2026-09-02. V3 reuses only its provider session/container; Supabase
remains the sole business authority, and frozen V1 senders, writers and webhook
workers are not active V3 dependencies. The unpaired companion `evo-inbox`
session is preserved as historical deployment evidence, never an alias,
fallback or second current session, and #566/#568 do not require another QR
scan. Under ADR 0026, completed #566/#568 verification was read-only at the
provider boundary: it did not require a selected inbound message, Gemini
provider call or WhatsApp send and therefore did not claim real delivery.
Production webhook transfer is a separate controlled cutover that first proves
the old owner inactive and leaves exactly one V3 owner.
_Avoid_: public WAHA port, multi-session production target, session alias

**Manual-Send WAHA Runtime Binding**:
Historical repository configuration used by the private
manual-send worker: exact session `evo-inbox`, exact private WAHA endpoint and
a Supabase Vault secret reference resolved only by a service-role RPC. It
replaces the live worker's legacy SQLite settings read. Migration 081 adds the
supported service-only provision and non-secret configuration-status RPCs;
the operator CLIs use only those boundaries and never contact WAHA. This is
repository and disposable-local proof until an authorized operator provisions
the real Vault binding and separately verifies the provider without a customer
send. A `ready` configuration result proves the stored binding and secret hash,
not WAHA connectivity or message delivery. Stage one does not activate or use
this binding to send.
_Avoid_: current send authority, SQLite fallback, provider proof

**Admissions Inquiry**:
The pre-contract request from a prospective student or decision-making family member that still needs qualification and a next action.
_Avoid_: student file, confirmed client, application

**Admissions Lead**:
The canonical EVO/Supabase record that links an Admissions Inquiry to one
client, responsible staff member, stage, next action, deadline, provenance and
optional external identifiers.
_Avoid_: applicant file, amoCRM master record, local Inbox deal

**Applicant**:
The person seeking admission to a school, university, language course, Foundation, bachelor, master, or doctoral program.
_Avoid_: lead, payer, parent

**Student Operational File**:
The post-agreement platform record used to manage the applicant's admissions
delivery, including multiple university applications, documents, Curator-owned
visa work, payments, tasks, and support. The normal handoff requires confirmed
contract and first mandatory payment, then assigns Admissions ownership and
starter work. Student Portal follows in a later milestone.
_Avoid_: lead, WhatsApp conversation, amoCRM deal

**Decision Participant**:
A parent, guardian, sponsor, or other person who materially participates in the applicant's choice, consent, or payment.
_Avoid_: applicant, contact owner

**Admissions Consultation**:
The structured conversation that clarifies the applicant's profile, destination, program, intake, language, academic standing, budget, documents, and next action.
_Avoid_: sales pitch, guaranteed assessment

**Admissions Route**:
The agreed country, level, language pathway, program direction, intake, and funding approach used to plan an applicant's case.
_Avoid_: generic recommendation, single lead stage

**Intake**:
The defined period when a program begins and for which an applicant submits an application.
_Avoid_: deadline, application date

**University Application**:
One applicant's attempt to enter one specific university and program for a specific intake, with its own deadline, status, evidence, and result.
_Avoid_: student file, sales lead

**Approved Catalog Institution**:
A university or college whose normalized identity and source revision passed validation and explicit administrative review before staff may select it in an application.
_Avoid_: source row, unreviewed recommendation, guaranteed destination

**Catalog Import Batch**:
A bounded set of institution candidates tied to one reviewed source revision that must be staged, validated, and explicitly approved or rejected as a unit.
_Avoid_: live connector, direct catalog write, automatic publication

**Catalog Import Candidate**:
A typed, non-customer staging record for one proposed university or college, carrying opaque row provenance and validation results but no approved status of its own.
_Avoid_: approved institution, student application, raw source payload

**Platform Contract Draft**:
An immutable, versioned plain-text proposal generated from an approved template
and typed Platform fields resolved by the database for one authorized student
case. Approval records staff review and does not make the artifact a signed
legal contract or prove PDF/DOCX, e-signature, delivery, or customer acceptance.
_Avoid_: signed contract, provider document, chat-generated promise

**Post-Contract Operational Report**:
An immutable versioned snapshot of the delivered, open and blocked service
items for one active or closed student case, including evidence, owner and next
action where required. It reports EVO work without claiming an external
admission, scholarship or visa outcome.
_Avoid_: sales stage, guaranteed result, mutable checklist

**Decision Backlog Entry**:
A versioned question-and-answer record that remains unresolved until an explicit answer is supported by reviewed source or evidence. Reopening or retiring the decision creates a new effective version rather than changing its history.
_Avoid_: free-form note, silent default, answer inferred from chat

**Approved Prompt Artifact**:
A reviewed version of either the Lead Manager system instructions or EVO business context that may be pinned to an AI draft request. It is separate from approved country knowledge and customer messages.
_Avoid_: provider configuration, unreviewed prompt, customer transcript

**Country Knowledge Document**:
A reviewed, approved, and separately versioned body of country-specific
services, prices, routes, requirements, and handoff guidance used for retrieval.
Material containing an external-outcome guarantee is not approved knowledge.
_Avoid_: system prompt, unreviewed notes, customer transcript

**Owner-Approved Business Claim**:
A service, price, process, or promise that the responsible EVO owner has explicitly accepted for operational use, even when broader governance work remains open.
_Avoid_: externally verified fact, AI inference

**EVO Service Fee**:
The amount charged by EVO Admissions for the approved scope of consultation and admissions support.
_Avoid_: tuition, provider fee, total study budget

**Third-Party Study Cost**:
A payment to a university, government, insurer, translator, airline, landlord, or other provider that must remain separate from the EVO Service Fee.
_Avoid_: EVO revenue, package price

**External Outcome**:
An admission, scholarship, or visa decision made by a university, scholarship body, consulate, migration authority, or other outside organization.
_Avoid_: internal task result, CRM stage

EVO may commit to completing its own contracted services and obligations, but
must not guarantee admission, scholarship, visa, or another external decision.

**Manager Handoff**:
The deliberate transfer from AI-assisted qualification to a responsible EVO employee when the answer is missing, case-specific, sensitive, exceptional, or ready for consultation or application.
_Avoid_: failed reply, silent abandonment

**Sensitive Applicant Document**:
A passport, education record, medical form, bank statement, criminal-record certificate, or other personal case file whose archive metadata may be classified but whose contents must not be extracted into an AI knowledge base.
_Avoid_: knowledge-base content, public brochure

**EVO Business Message**:
An email or other communication whose substance concerns EVO services, applicants, universities, partners, employees, operations, or decisions and may contain candidate business knowledge.
_Avoid_: every account message, automatically approved knowledge

**Restricted Account Message**:
A personal message, spam item, login or password-reset message, security code, payment credential, or unrelated automated notification that must remain outside the AI knowledge bases.
_Avoid_: irrelevant knowledge, safe training data

**Uncertain Message**:
A message whose business relevance or sensitivity cannot be determined confidently and therefore requires human review before any knowledge is extracted from it.
_Avoid_: automatically approved message, harmless message

**Knowledge Candidate**:
An extracted business statement about EVO, admissions, countries, universities, partners, services, costs, processes, responsibilities, or recurring client questions that has not yet been approved as current knowledge.
_Avoid_: approved fact, raw message, personal case file

**Anonymized Case Pattern**:
A reusable lesson derived from an individual applicant case after names, contact details, identifiers, documents, and other personal data have been removed.
_Avoid_: client profile, redacted document copy

**Routine Knowledge Approval**:
An agent decision that promotes clear, non-sensitive, well-sourced, and non-conflicting business knowledge without waiting for separate owner confirmation.
_Avoid_: automatic approval of every extraction, owner-only approval

**Escalated Knowledge Decision**:
A decision reserved for the user or EVO director because sources conflict, confidence is low, or the claim affects legal terms, prices, guarantees, refunds, credentials, or personal data.
_Avoid_: routine review, agent guess

**Excluded Trash Content**:
Any file located in an exported Google Drive or Gmail trash folder; it remains preserved in the raw archive but is outside knowledge analysis regardless of apparent business relevance.
_Avoid_: historical knowledge source, lower-priority candidate

**Business Attachment**:
An email attachment containing EVO operational, contractual, university, country, service, process, or partner information that is eligible for knowledge analysis under the same sensitivity rules as other sources.
_Avoid_: every attachment, applicant document

**Duplicate Source File**:
Two or more source files with identical content confirmed by SHA-256; they represent one analysis item while retaining every source location in provenance.
_Avoid_: same filename, repeated knowledge

**Internal Employee Profile**:
An employee's name, work role, responsibility area, and work contact information used by staff and the internal AI without including private, financial, credential, or unrelated correspondence data.
_Avoid_: personnel file, public biography

**Public Team Profile**:
An employee name, photograph, role, and biography explicitly permitted for the client knowledge base or public website.
_Avoid_: internal employee profile, inferred consent

**Knowledge Authority Order**:
The precedence used to resolve competing claims: latest user or EVO director confirmation, applicable signed agreement, current official external source, newest active EVO document, latest confirmed email or WhatsApp agreement, then legacy Notion or draft material.
_Avoid_: newest file wins, all sources are equal

**Student Cabinet** («кабинет»):
The student's own login space in EVO, on the website and in the phone app, where the student sees the case, the documents and the chat with the team. Students already read «Кабинет студента», «Войти в кабинет» and «Ваш кабинет EVO», so «кабинет» is the one Russian word for it in every staff screen, ready message, error and document (decision of the owner, 2026-12-03). «Платформа» stays only the name of the EVO Platform product and its Settings section; since 2026-12-04 «Портал» is the name of the website app.evoadmissions.com (the English "Student Portal" in architecture documents), and the cabinet is the student's own space on the portal and in the app; «портал» is not a name of the cabinet (decision of the owner, CLAUDE.md rule 8).
_Avoid_: портал, платформа, аккаунт, личный кабинет, «доступ к порталу», «доступ к платформе» (as names of the cabinet)

**Cabinet State**:
The one status the staff card shows for a case's cabinet, with one or two actions, read from the database and never guessed in the browser: «Кабинета нет» (action «Открыть кабинет»: a temporary password and a ready WhatsApp message); «Ждёт решения» (the student's own «Новая регистрация» is waiting: «Одобрить», «Отклонить»); «Не входил» (the cabinet is open and the student has never signed in: a new password and the ready WhatsApp message); «Входил 12.11» (the date of the last sign-in: «Сбросить пароль»); «Закрыт» (the case is closed: no cabinet actions, the date of the last sign-in stays visible). The System Admin and the curator of the case may open a cabinet and reset a password (363, 374); the curator sends the ready message to the student by hand in WhatsApp. EVO sends no invitation e-mail. When the database answers without a sign-in date, or the student is not readable (blocked profile, inactive membership), the card says only «Кабинет открыт» and never «Не входил» or «Входил»: that is a display fallback, not a sixth status. The lead card has no cabinet status of its own: it shows the registration («Кабинета нет» with «Ссылка для регистрации», «Ждёт решения», «Регистрацию отклонили», «Регистрация одобрена») or «Дело создано» / «Дело закрыто» with a link to the case's cabinet card; a cabinet with a temporary password is opened in the case (or, for a brand-new person, in «Настройки → Кабинеты студентов»), never from the lead card.
_Avoid_: a sixth status, e-mail delivery states (invitation sent, provider confirmed, code), «анкета ждёт решения» as a cabinet status

**New Registration** («Новая регистрация»):
A student's own sign-up through the personal registration link, waiting for a staff decision. «Заявка» is only an application to a university (see University Application) and «Анкета» is only the student's profile questionnaire; neither word names a registration or a request for access.
_Avoid_: заявка на доступ, заявка (for a registration), анкета (for a registration)

## Admin knowledge migration — 2026-09-19

Current contract: [CRM Knowledge Base](docs/archive/plans/2026-09-19-crm-knowledge-base-plan.md). Astra owns the Admin library, local-source migration/sorting and export. Fable owns Portal/App and coordinates shared schema/release operations until recorded handoff.

The four roots of `/Users/iskhak.tazhibaev/Documents/01_Projects/EVO_Знания` are the migration sources and preserved archive, not a bidirectionally synchronized editing surface. Only verified migration/read/export establishes CRM as the working library. CRM «Клиентская база» means personal dossiers; the historical local name denotes general knowledge approved for client AI. Preserve the latter's approval and source metadata when sorting into internal topics. Existing AI bundles are not republished. Raw archives, personal files and SOPS secrets retain separate storage/access boundaries.
