# Quote stage on_enter_status

`tenant_quote_pipeline_stages.on_enter_status` has existed since `0074`. Settings now read and write it. No new migration.

## Settings

`/settings/quotes-pipeline` shows **When a quote enters** on each custom stage, and the same choice when adding a stage. **None / leave unchanged** stores null. System columns keep the status they already map to; the form posts a hidden value for them so the field list stays aligned, and the action does not overwrite `on_enter_status` on system rows.

`parseOnEnterStatus` in `lib/tenant/quotePipelineStageForm.ts` allows only `draft`, `sent`, `accepted`, `declined`, `expired`, blank, or `none`. Anything else redirects with `error=invalid_on_enter_status` before any update or insert.

## Moving a card

`quoteStageMoveWrites` is what `moveTenantQuoteToStage` follows. A custom stage with `on_enter_status` set returns `set_status`. The move writes that status (which also parks the quote on the system column for that status), then `thenStageId` puts `pipeline_stage_id` back on the custom stage. A custom stage with null returns `stage_only`, so the system status stays put. Setting the stage to Accepted does not skip the customer-sign rule inside `moveTenantQuoteStatus`.
