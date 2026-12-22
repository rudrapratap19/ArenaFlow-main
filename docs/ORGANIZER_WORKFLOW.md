# Organizer workflow

The [organizer scope](DAY_3_FOUR_SPORTS.md#organizer-scope) supports multiple requested sports and partial approvals.

From the participant dashboard choose **Organizer access**. A verified applicant submits organization, category, city, one to four requested sports, optional experience, a 20 to 500 character explanation and acceptance of version 1 terms. The page displays the profile name and verified email without copying them into the application.

Each UID has one application document with a random application ID. The application ID identifies the reviewed submission. Pending requests cannot be overwritten. A pending applicant can withdraw. A rejection includes a participant-visible reason. Reapplication after rejection or withdrawal creates a new ID. A revoked organizer needs operator review before any further application.

Approval updates the application and role, publishes the organization name, city, approved sports and public metadata, and writes a private audit record. The directory never receives the applicant email, experience or reason. Partial revocation keeps remaining sports active. Full revocation restores participant permissions and removes the listing. Suspension blocks protected operations, preserves history and removes any public listing.

The local operator utility only handles fictional data. Production still needs authenticated operator identity, review policy, rate limits, appeal handling, ownership reassignment, and a secure deployment before real applications can be reviewed.
