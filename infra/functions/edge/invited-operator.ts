// What redeem-invitation (cognito-accounts.ts) tells the Pre sign-up trigger
// (infra/src/lambda/auth/pre-sign-up.ts) when it creates a new operator
// (AWS22): "check that Supabase does not have this account". It travels in
// the ClientMetadata of AdminCreateUser, so the internet-facing function
// never needs the Supabase keys the trigger reads.
export const INVITED_OPERATOR_METADATA_KEY = 'transport_flow';
export const INVITED_OPERATOR_FLOW = 'operator_invitation';
