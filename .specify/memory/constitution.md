# MAVIS Bitrix Expert Assistant Constitution

## Principles

### I. Test contact isolation
Any pilot AI action MUST verify the explicitly configured test phone tail and deal ID before reading CRM context, creating a timeline entry, task, or outbound message.

### II. Conservative sales communication
The pilot MUST hand off price, discount, deadline, guarantee, payment, legal, conflict, or unclear requests to a human. It MUST NOT invent commercial facts.

### III. Preserve existing traffic
The existing Wazzup webhook MUST acknowledge and process non-test traffic exactly as before. Pilot failure MUST result in no outbound message.

### IV. Traceable outcomes
Every test inbound message and decision MUST be recorded against the test deal without exposing secrets.

## Constraints

- The Wazzup pilot remains limited to deal `38072` and the verified phone ending in `5898`.
- The Sales → Production context feature is allowed to update the existing Bitrix business process that creates production deals; it must not change deal stages or communicate with clients.
- Wazzup API secrets and the separate Sales Context robot token remain environment variables or protected Bitrix workflow values.
- Deployment needs explicit user approval.

## Working process

Changes require a targeted verification plus review of the Git diff before deployment.

## Governance

This constitution has priority over feature implementation decisions.

**Version**: 1.1.0 | **Ratified**: 2026-09-08 | **Last Amended**: 2026-12-04
