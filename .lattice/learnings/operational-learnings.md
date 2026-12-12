# Operational Learnings

Experiential patterns from practice. Complements standards (what should be) with experience (what we keep learning).

## Design Patterns

## Implementation Craft

## Quality Signals

- 2026-12-12 [bug fix] Date-boundary tests must pin the timezone (Asia/Bangkok) or use fake timers — local-date assertions drift by machine timezone and hide real failures.

## Reliability

- 2026-12-12 [bug fix] Whole-row modal saves must merge the live row's append-only collections before writing — a stale array overwrites concurrent adds even when the CAS token is fresh.
- 2026-12-12 [bug fix] A retry is only idempotent when it reuses the same record+entry identity and version; re-read and rebuild, or abort — a stale-snapshot retry can duplicate a stop or orphan a technician.

## Structural Health