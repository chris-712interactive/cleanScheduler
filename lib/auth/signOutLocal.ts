/** Local sign-out clears this host only. Global would revoke every device session. */
export const LOCAL_SIGN_OUT = { scope: 'local' } as const;

export async function signOutLocalSession(auth: {
  signOut: (options: { scope: 'local' }) => Promise<unknown>;
}): Promise<void> {
  await auth.signOut(LOCAL_SIGN_OUT);
}
