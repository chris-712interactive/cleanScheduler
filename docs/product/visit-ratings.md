# Client visit ratings

After a cleaning is completed, the client can rate it from 1 to 5 stars and leave an optional comment. Consultations are not rated.

Two ways in:

- The review-request email and the visit summary email include a star for each score. Each star opens a public page. The link is single-use and expires in about 30 days. Saving the rating shows a short thank-you and an optional comment box.
- A signed-in customer can rate the same visit from the customer portal under Visits. One rating per visit. It can be changed for 7 days.

The public review link (Google or the company's review URL) is in the email for every client, ahead of the stars. A low score does not hide that link, and it does not change who receives a review request. A comment added after the stars is shown on the schedule alert for that visit. The alert email is still sent once.

When a rating is at or below the office threshold (default 3), owners and admins see an alert on the schedule and get one email for that visit. The company's business email is included when it is set.

Owners and admins see the average and the count on Reports → Quality and profit, per cleaner, plus a list of recent low ratings. The visit page shows the rating to the office and to a cleaner assigned to that visit.

Settings → Operations: "Ask clients to rate completed visits" (on by default) and "Alert the office at or below" (default 3).

Apply `supabase/migrations/0149_visit_ratings.sql` by hand before the links and the portal control can save. Ratings are included on every plan.
