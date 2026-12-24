# PeopleNest Phase 2 Security Specification

## 1. Data Invariants
1. **Authenticated & Verified Access Only**: Every read and write operation requires `request.auth != null` and `request.auth.token.email_verified == true`.
2. **No Self-Assigned Privileges**: Users registering their own `/users/{uid}` profile may only register with `role == 'EMPLOYEE'` (unless verified as the bootstrapped owner in `/admins/{uid}`) and may never escalate their own `role`, `status`, or `companyId`.
3. **PII Isolation**: Sensitive fields (`email`, `phone`, `address`, `emergencyContact`) live strictly under `/users/{uid}/private/contact`, readable only by the document owner (`uid == request.auth.uid`) or verified Super Admin / HR Admin.
4. **Immutable Audit Trail**: `/companies/{companyId}/audit_logs/{logId}` is strictly append-only (`allow update, delete: if false`), requires `actorUid == request.auth.uid`, and enforces server timestamp `createdAt == request.time`.
5. **Company-Level Separation**: Users can only access company settings and audit logs belonging to their assigned `companyId`, and only Super Admin / HR Admin can mutate company configuration.
6. **Zero Recruitment Scope**: No recruitment collections, permissions, or endpoints exist anywhere in the schema.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Profile Read**: Unauthenticated client requests `GET /users/user_123` -> Denied by Master Auth Gate.
2. **Unverified Email Write**: Authenticated user with `email_verified == false` attempts `CREATE /users/user_123` -> Denied by email verification check.
3. **Self-Role Escalation on Create**: New user attempts `CREATE /users/user_999` with `{ role: "SUPER_ADMIN" }` -> Denied because self-registration only permits `EMPLOYEE`.
4. **Self-Role Escalation on Update**: Existing `EMPLOYEE` attempts `UPDATE /users/user_999` changing `{ role: "HR_ADMIN" }` -> Denied because non-admins may only update `displayName` and `photoUrl` via `affectedKeys().hasOnly(...)`.
5. **Admin Registry Spoofing**: Non-admin user attempts `CREATE /admins/attacker_uid` -> Denied because `/admins` writes require existing `isSuperAdmin()` or verified bootstrap owner email.
6. **Shadow Field Injection**: User sends `UPDATE /users/user_999` with `{ displayName: "Valid", isVerifiedOverride: true }` -> Denied by `keys().hasOnly(...)` and `affectedKeys().hasOnly(...)`.
7. **PII Blanket Scrape**: `EMPLOYEE` attempts `GET /users/other_uid/private/contact` -> Denied by PII ownership/admin gate.
8. **Cross-Tenant List Query**: `EMPLOYEE` attempts `LIST /users` without owning/admin scope -> Denied by query rule enforcing `resource.data.uid == request.auth.uid` or admin lookup.
9. **Path ID Poisoning**: Client attempts `CREATE /companies/<200-char-invalid-id!@#>` -> Denied by `isValidId()` regex and size check (`<= 128`).
10. **Immutable Timestamp Tampering**: Client attempts `CREATE /companies/default-org/audit_logs/log1` with forged `createdAt` (`!= request.time`) -> Denied by temporal integrity check.
11. **Audit Log Mutation / Deletion**: `SUPER_ADMIN` or `EMPLOYEE` attempts `UPDATE` or `DELETE` on `/companies/default-org/audit_logs/log1` -> Denied (`allow update, delete: if false`).
12. **Unauthorized Company Policy Change**: `MANAGER` or `EMPLOYEE` attempts `UPDATE /companies/default-org/settings/default` -> Denied because settings writes require `SUPER_ADMIN` or `HR_ADMIN`.

## 3. Phase 4 Time, Attendance & Shift Additions
- **Single Active Daily Session (`attendance_records`)**: Deterministic `${employeeId}_${workDate}` document ID prevents overlapping sessions on the same date; employees cannot modify a record once `clockOutTime` is recorded (must request an `AttendanceCorrection`).
- **Correction Terminal Locking (`attendance_corrections`)**: Pending correction requests can only be transitioned once (`approved` or `rejected`) by the assigned Manager (`managerUid == request.auth.uid`) or verified HR/Super Admin.
- **Timesheet Workflow (`timesheets`)**: Employees may only edit `draft` or `rejected` entries and request corrections on `submitted`/`approved` entries; Managers and HR Admins alone can set `approved` or `rejected`.
- **Zero-Get List Queries**: Every `allow list` rule evaluates `resource.data` directly against `request.auth.uid` or bounded UID arrays (`hrAdminUids`, `managerUids`).

## 4. Phase 5 Leave, Holiday & Notifications Additions
- **Configurable Leave Types & Holidays (`leave_types`, `holidays`)**: Readable by verified company members via `companyId` match; mutations (`create`/`update`) are strictly restricted to `SUPER_ADMIN` and `HR_ADMIN`.
- **Two-Stage Leave Approval Workflow (`leave_requests`)**: Leave requests start in `pending_manager` (or `pending_hr` when created by HR for direct approval), allow Manager first-stage review (`pending_manager -> pending_hr` or `rejected` with mandatory reason) and HR final sign-off (`approved` or `rejected` with mandatory reason), and allow applicant cancellation only before final decision. Terminal states (`approved`, `rejected`, `cancelled`) are immutable.
- **Persistent Notifications (`notifications`)**: Scoped per recipient (`recipientUid == request.auth.uid`) or HR Admin/Owner governance; recipients may only update `isRead` and `updatedAt` via `affectedKeys().hasOnly(...)`.

## 5. Phase 6 Payroll Management & PDF Payslips Additions
- **Salary Structures & Monthly Runs (`salary_structures`, `payroll_runs`)**: Restricted strictly to `SUPER_ADMIN` and `HR_ADMIN`; Managers and Employees have zero `get`, `list`, or write access to payroll drafts or compensation templates.
- **Draft-to-Finalized Immutability (`payroll_runs`)**: Draft payroll runs (`status in ['draft', 'in_review']`) allow pre-finalization adjustments and review status updates. Once finalized (`status == 'finalized'`), a payroll run is immutable and transitions atomically alongside employee `payslips` creation using `existsAfter(...)`.
- **Self-Service Payslip Isolation (`payslips`)**: Only `finalized` payslips are persisted to `payslips`. `SUPER_ADMIN` and `HR_ADMIN` can read all company payslips; `EMPLOYEE` users can read only their own finalized payslip (`employeeUid == request.auth.uid`); Managers have no access to other employees' payslips. Updates and deletes on finalized payslips are denied (`allow update, delete: if false`).

## 6. Phase 7 Performance, Expenses & Document Vault Additions
- **Performance Goals & Appraisal Reviews (`performance_goals`, `performance_reviews`)**: Readable only by `SUPER_ADMIN`, `HR_ADMIN`, the owning employee (`employeeUid == request.auth.uid`), or the assigned manager (`managerUid == request.auth.uid`). Employees may only update their own goal progress or submit their self-review while `status == 'self_pending'`; only the assigned manager or HR/Super Admin may submit manager ratings and complete reviews.
- **Expense Claims (`expense_claims`)**: Multi-stage reimbursement pipeline (`pending_manager -> pending_hr -> approved -> reimbursed`, or `rejected`/`cancelled`). Managers review `pending_manager` claims for their team; only `HR_ADMIN`/`SUPER_ADMIN` may approve final finance sign-off or mark claims `reimbursed`.
- **Document Vault (`employee_documents`)**: Strict role isolation (`HR_ADMIN`, `SUPER_ADMIN`, and the owning `employeeUid == request.auth.uid`). Managers cannot access other employees' personal contracts or ID documents.

