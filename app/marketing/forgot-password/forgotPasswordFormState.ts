export function forgotPasswordFormLocked(outboundSuppressed: boolean): {
  emailDisabled: boolean;
  submitDisabled: boolean;
} {
  return {
    emailDisabled: outboundSuppressed,
    submitDisabled: outboundSuppressed,
  };
}
