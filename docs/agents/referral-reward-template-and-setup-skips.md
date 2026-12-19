# Referral reward templates and skippable setup steps

Group F office fixes. No migration.

## Referral reward templates

`/settings/referrals` can create a promotion in place. `createReferralRewardTemplateAction` reuses `parsePromotionForm` and `insertTenantPromotion`, then checks owner/admin role plus `customerReferralProgram` and `customerPromotions`. The insert is tenant-scoped. After a successful create the page refreshes and `selectCreatedReferralRewardTemplate` selects the new id on empty visible reward dropdowns. The selected id and the new option are kept in session storage so a post-create refresh cannot reset the dropdown before **Save referral program**. After save, the form reset is ignored and the saved template stays selected. Duplicate codes and parse errors stay on the form.

`createTenantPromotionAction` uses the same insert helper. Do not apply hosted SQL from this change.

## Skippable setup steps

Every getting-started step, including required ones, can be skipped with **Skip for now**. Skips append to `tenant_onboarding_profiles.checklist_optional_skips`. A skipped required step counts as complete for progress, nav badge, dashboard focus mode, and `checklist_completed_at`. The step stays linked so the owner can still open it and finish the work later. Locked trial steps can also be skipped; they already did not block completion.

`skipChecklistStepAction` accepts any id in `OWNER_ONBOARDING_SKIPPABLE_STEP_IDS`. The dashboard **Next up** card and `/getting-started` both post that action.
