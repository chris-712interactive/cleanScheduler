# Suggest dispatch

Owners and admins on Business and Pro can suggest a crew and a stop order for one day. Starter and the free trial do not include it. The screen says which plan does. A paused Stripe subscription locks this tool and the rest of routing, and the screen says the subscription is paused and to resume it from Billing. A past-due subscription keeps it.

## Where

- **Schedule → day view.** Open **Suggest dispatch** on the helper strip above the calendar.
- **Schedule → Day map.** The same control, above the single-cleaner stop order.

Field employees do not see this control and cannot apply a plan.

## What you see

Each cleaner gets a colored list. The colors use the same palette as the day map. A total sits above the lists. Visits that are not placed are under **Unassigned**, with a reason.

A visit that is checked in, finished, a consultation, or has a fixed arrival window stays with its current crew. A visit that already has two or more people stays with that team. This screen does not build a new team.

Each cleaner’s **Max jobs per day** is a hard cap. Jobs that stay with that cleaner — locked visits, team visits, and visits with no map point — count toward it. A team visit counts for every person on it, even when the stop is listed on only one cleaner. When those team visits fill the cap, or leave one job of room, that cleaner’s list says so. Jobs this suggestion is allowed to move do not count until they are placed. Leave the cap blank for no limit. That blank is the only no-limit value. A saved cap is a whole number from 1 to 20. When a visit does not fit on anyone, it stays unassigned. The screen states how many visits could not be placed and the reason for each group, then lists the visits. Apply checks the cap again. A plan that would put someone over their max is not saved.

Until a road engine is connected, miles are labeled **straight-line estimate**. They are not driving miles.

When the self-hosted road engine is connected, the same screen shows **drive time and miles**. One solve covers every cleaner. A stop the road network cannot reach is unassigned as **No road route**. If the engine is not set up, is turned off for this environment, or does not answer in time, the screen stays on the straight-line estimate.

## Apply

Nothing is saved when the suggestion opens. **Apply dispatch** reassigns the flexible visits and saves **Stop 1**, **Stop 2**, and so on for each cleaner. If the day changed after the suggestion was built, apply stops and asks you to suggest again.

Apply emails each cleaner whose crew or stop order actually changed. One message covers the whole day: what changed, the updated stops in the workspace timezone, and a link to that day on their schedule. It does not text anyone. The person who clicked Apply is left off that email when the change does not affect anyone else. Inactive members and members with no login email are skipped. The schedule still saves if email cannot be sent.

The schedule reads `route_sequence` when it exists. If migration **`0130`** has not been applied yet, apply stays off. Migration **`0133`** is the save step. Apply both by hand before using Apply dispatch. This change does not apply them for you.
