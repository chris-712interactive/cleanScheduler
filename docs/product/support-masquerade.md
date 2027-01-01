# Support access

An owner or admin decides when Clean Scheduler support may open the workspace.

On **Contact support** (`/settings/support`):

- **Allow support to enter** for 1 hour, 4 hours, or 24 hours. Support cannot open the workspace before that allowance, or after it ends.
- The page shows whether support is allowed, whether someone is in the workspace now, and when the allowance ends.
- **End support access** closes every open support session immediately and withdraws any allowance that is still pending.
- **Support activity** lists each session and what happened during it: the allowance, sign-in, pages opened, and the end of the session.

Platform staff see the same sessions and actions on **Audit log**. They can enter only while the allowance is still open. A support session still ends on its own after one hour. The audit list shows **Open** only while that hour and the consent grant are live; a session past either limit shows **Expired**. Access rules are unchanged.

Apply migration `0158` before this screen can save an allowance. Until then, support entry stays closed.
