import type { DB } from "./schema.js";
import { createInvitation, redeemInvitation, type CreateInvitationInput, type RedeemInvitationInput, type InvitationDelegationOptions } from "./invitation.js";
import type { SessionReader } from "@chester-hill-solutions/auth";

import { auth, createSessionReader, type AuthSessionSource } from "./index.js";

declare const instance: AuthSessionSource;
declare const reader: SessionReader;

const _reader: SessionReader = createSessionReader(instance);

void _reader;

const configured = auth({
  secret: "test-secret-minimum-32-characters-long",
  baseURL: "http://localhost:5173",
});

const _fromConfig: SessionReader = createSessionReader(configured);

void _fromConfig;


declare const invitationDb: DB;
declare const invitationInput: CreateInvitationInput;
declare const redemptionInput: RedeemInvitationInput;
declare const delegation: InvitationDelegationOptions;
void createInvitation(invitationDb, invitationInput, delegation);
void redeemInvitation(invitationDb, redemptionInput, delegation);
// @ts-expect-error Missing product role vocabulary cannot grant an invitation.
void createInvitation(invitationDb, invitationInput);
// @ts-expect-error Missing product role vocabulary cannot redeem an invitation.
void redeemInvitation(invitationDb, redemptionInput);
