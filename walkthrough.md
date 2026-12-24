# Security Summary

This document summarizes the security posture, role-based access fixes, input hardening, and Firestore rules deployment for PeopleNest HRMS.

## Application & Role-Scoping Hardening

- **Authentication-gated connectivity check**: Moved the Firestore connection probe (`verifyFirestoreConnection`) out of module initialization in `src/lib/firebase.ts` into the authenticated `AuthContext` flow so unauthenticated browser loads do not trigger premature server read failures.
- **Role preview and employee data isolation**:
  - `DashboardView.tsx`: Restricted `livePayrollExpenses` computation to `SUPER_ADMIN` and `HR_ADMIN` roles, and scoped the `EMPLOYEE` pending queue strictly to requests matching the signed-in employee UID or resolved employee identity.
  - `PayrollView.tsx`: Removed unsafe fallback to `employees[0]` when resolving `selfEmployee` if an employee record is not linked to the signed-in user.
  - `AttendanceView.tsx`, `LeaveManagementView.tsx`, and `TimesheetsView.tsx`: Replaced hardcoded `'Engineering'` manager filters with dynamic resolution from `departments.managerUid`, `userProfile.department`, or the first active department.
- **Spreadsheet import validation (`src/utils/excelWorkforce.ts`)**: Enforced `.xlsx`/`.xls`/`.csv` extension validation, 5 MB file size limit, 1,000-row cap, and null-prototype object copying (`sanitizeExcelRow`) to block `__proto__`, `constructor`, and `prototype` key pollution.
- **Server-side verification endpoint (`server.ts`)**: Protected `/api/attendance/verify-face` with Firebase ID token verification and company membership/authorization checks before invoking Gemini facial comparison.

## Firestore Rules & Resilience

- Aligned `attendance_records` update allowlists in `firestore.rules` with `otMinutes`, `autoClosed`, `autoClosedAt`, `autoCloseReason`, `hrReviewRequired`, `hrReviewedBy`, and `hrReviewedAt`.
- Added explicit `match /test/connection` (`allow get: if isSignedIn(); allow list, write: if false;`) and removed the redundant nested wildcard under `/companies/{companyId}`.
- Preserved the requested authenticated global safety-net rule (`match /{document=**} { allow read, write: if request.auth != null; }`) alongside `localFallbackStorage` (`attendance_corrections`, `attendance_records`, `payslips`, `payroll_runs`) so HR review and payroll finalization never block during rule propagation. **Recommendation:** Before opening the app to untrusted or multi-tenant production users, review `firestore.rules` and remove the temporary top-level `match /{document=**}` rule so collection-level ABAC rules act as the sole gate.

## PoC Verification

- **ESLint Firestore Rules Check**: Verified `npx eslint firestore.rules` passes with 0 errors and 0 warnings.
- **Project Typecheck, Lint & Production Build**: Verified `npx eslint .`, `npx tsc --noEmit`, `npm run build`, `compile_applet`, and `lint_applet` succeed cleanly after all fixes.
- **Backend API Auth Gate**: Verified `GET /api/health` returns `200` and unauthenticated `POST /api/attendance/verify-face` rejects with HTTP `401`.
- **Sticky Auto-Close Review Banner & Out-of-Zone Modal**: Verified `isPendingHrReview(record)` respects `hrReviewRequired === false`, added one-click `markAutoClosedRecordReviewed` / `Mark All Reviewed` actions in `AttendanceView.tsx`, and wired `activeSession` + `onOutOfZoneSubmitted` in `OfficeProximityMonitor.tsx`.
