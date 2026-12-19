import type { AuthUser, SessionReader } from "./types.js";

declare const reader: SessionReader;

declare const user: AuthUser;

// SessionReader contract
const _userIdCheck: Promise<{ userId: string | null; headers: Headers }> =
  reader.getSessionUserId(new Request("http://localhost"));

const _userCheck: Promise<{ user: AuthUser | null; headers: Headers }> =
  reader.getSessionUser(new Request("http://localhost"));

void _userIdCheck;
void _userCheck;

// AuthUser fields
const _id: string = user.id;
const _email: string = user.email;
const _verified: boolean | null | undefined = user.emailVerified;

void _id;
void _email;
void _verified;
