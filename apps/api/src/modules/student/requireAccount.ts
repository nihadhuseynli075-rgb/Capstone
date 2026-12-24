import type { NextFunction, Request, Response } from "express";
import { supabaseAdmin } from "../../lib/supabaseAdmin";
import { ageRequired, ageStatusOf } from "./accountAge";
import { isTokenOfDeletedAccount, signedInAccount, type SignedInAccount } from "./studentAuth";

export const signInAgain = { message: "Sign in again to continue." } as const;

/**
 * For a token whose account no longer exists. Still a 401, but with a code of
 * its own: a delete whose answer was lost on the way is told apart by it from
 * a sign-in that has merely ended, which proves nothing about the account.
 */
export const accountGone = { code: "account-gone", message: "This account has been deleted." } as const;

/**
 * Middleware for routes that belong to a signed-in account and to nobody else.
 *
 * Profiles and friends both work this way: the account is worked out from the
 * access token alone and no id is taken from the request, so there is no way to
 * name somebody else's. What differs is what to say when there are no accounts
 * to have, so each router passes in its own answer for that.
 *
 * A new account that has not given its year of birth yet is refused with
 * ageRequired (see accountAge), except on the routes a router lists in
 * `withoutAge`, as [method, path] within the router: asking where it stands,
 * giving the year, and deleting the account. Accounts made before the check
 * began are not affected.
 */
export function requireAccount(
  unavailable: { code: string; message: string },
  options: { withoutAge?: Array<[string, string]> } = {}
) {
  return async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    // Without Supabase there are no accounts. The page shows this rather than
    // failing on every button.
    if (!supabaseAdmin) {
      response.status(503).json(unavailable);
      return;
    }

    try {
      const account = await signedInAccount(request);

      if (!account) {
        response.status(401).json((await isTokenOfDeletedAccount(request)) ? accountGone : signInAgain);
        return;
      }

      const exempt = (options.withoutAge ?? []).some(
        ([method, path]) => request.method === method && request.path === path
      );

      const status = await ageStatusOf(account);

      // Deleted, while its token can still be valid, as far as the status
      // knows (see "missing" in AgeStatus): signed out, on every route behind
      // this middleware, the year-of-birth ones included. The tests routes,
      // which take a student key instead, check the same in canUseStudentKey.
      if (status === "missing") {
        response.status(401).json(accountGone);
        return;
      }

      if (!exempt && status === "pending") {
        response.status(403).json(ageRequired);
        return;
      }

      response.locals.account = account;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** The account `requireAccount` let through. Only call this behind it. */
export function accountOf(response: Response): SignedInAccount {
  return response.locals.account as SignedInAccount;
}
