# Security review | Day 1

| Risk | Local result | Outstanding verification |
| --- | --- | --- |
| SEC-01 Unrestricted development rules | Replaced with deny-by-default access and emulator tests | Deployed Firebase rules unknown. Check immediately before external use. |
| SEC-02 Self-granted privileges | Participant-only signup and protected role field | Provision and revoke organizers through trusted service. |
| SEC-03 Stored passwords | Removed persistence, cleared legacy preference keys before Firebase startup | Test upgrade from an installed legacy APK. |
| SEC-04 Navigation | Authentication boundary and organizer route checks | Enforce every sensitive operation independently, including active suspension. |
| SEC-05 Directory privacy | Bounded active public projection with no email UI | Limit backend projection fields. Redesign player documents before enabling roster reads. |
| SEC-06 Unsafe examples | Removed permissive setup snippets and demonstration signup instructions | Refresh legacy screenshots after redesign. |
| SEC-07 Diagnostics | Generic startup and auth errors, credential events suppress stringification | Replace remaining print calls and review other UI error strings. |
| SEC-08 Release trust | No remote changes | Separate projects, signing, App Check, email verification, protected API and data deletion remain open. |

Repository and history searches for common private key and live gateway markers returned no matches. This was a limited scan. No hosted IAM, billing, authentication settings, production logs, rules or account records were inspected. A Firebase client configuration is separate from a privileged service credential.

The rules suite uses only loopback addresses. It checks unsigned and cross-user writes, participant creation, invalid names and fields, private reads, listing, immutable privileges, owner updates, unknown paths and the bounded directory. Re-run with [local setup](../FIREBASE_SETUP.md).

Do not deploy this intermediate ruleset as a complete sports application. A permissive hosted database would still allow direct changes outside the app. Review hosted access separately. The fresh schema decision does not authorize deleting records.

## Day 2 follow-up

Email verification, active role changes, suspension, the local review utility and initial sports authorization rules are implemented. Match repository print diagnostics were removed. [Authorization](AUTHORIZATION.md) describes the new local access boundaries. App Check activation, hosted administrator identity and remote rule verification remain outstanding.
