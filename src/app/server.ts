import type { Server } from "node:http";
import express from "express";
import { demoMembers } from "./data.js";
import { html } from "./html.js";

export const createLegacyApp = () => {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.urlencoded({ extended: false }));

  app.get("/", (_request, response) => {
    response.send(
      html.page(
        "Operations Home",
        `<h1>Operations Home</h1>
        <div class="notice warning">
          This is a synthetic training system. Do not enter real member information.
        </div>
        <table class="legacy" aria-label="Available operations">
          <tr><th>Function</th><th>Description</th></tr>
          <tr><td><a href="/members">Member Inquiry</a></td><td>Locate a member and inspect deposit accounts.</td></tr>
          <tr><td>Transaction Posting</td><td>Unavailable in the training environment.</td></tr>
        </table>`,
      ),
    );
  });

  app.get("/members", (request, response) => {
    const error =
      typeof request.query.error === "string" ? request.query.error : "";
    response.send(
      html.page(
        "Member Inquiry",
        `<h1>Member Inquiry</h1>
        ${error ? `<div class="notice error" role="alert">${html.escape(error)}</div>` : ""}
        <form method="post" action="/members/search" autocomplete="off">
          <table class="legacy" aria-label="Member search form">
            <tr>
              <th><label for="member-number">Member Number</label></th>
              <td><input id="member-number" name="memberId" inputmode="numeric" aria-label="Member Number" /></td>
            </tr>
          </table>
          <button type="submit">Search</button>
        </form>
        <p class="muted">Training records: 10001 (active), 10002 (restricted), 30003 (slow response). Any other five-digit number is not found.</p>`,
      ),
    );
  });

  app.post("/members/search", async (request, response) => {
    const memberId =
      typeof request.body.memberId === "string"
        ? request.body.memberId.trim()
        : "";

    if (!/^\d{5}$/.test(memberId)) {
      response.redirect(
        `/members?error=${encodeURIComponent("Member Number must contain exactly five digits.")}`,
      );
      return;
    }

    if (request.headers.cookie?.includes("trainingExpireNext=1")) {
      response.setHeader(
        "Set-Cookie",
        "trainingExpireNext=0; Path=/; HttpOnly; SameSite=Strict",
      );
      response.redirect("/session/expired");
      return;
    }

    if (memberId === "90001") {
      response.redirect("/session/expired");
      return;
    }

    if (memberId === "30003") {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }

    response.redirect(`/members/${encodeURIComponent(memberId)}`);
  });

  app.get("/members/:memberId", (request, response) => {
    const memberId = request.params.memberId;
    const member = demoMembers[memberId];

    if (!member) {
      response.status(404).send(
        html.page(
          "No Member Found",
          `<h1>Member Inquiry Result</h1>
          <div class="notice warning" role="status">
            <strong>No member found.</strong> Verify the member number and try again.
          </div>
          <a class="button secondary" href="/members">Return to Member Inquiry</a>`,
        ),
      );
      return;
    }

    if (member.status === "Restricted") {
      response.status(403).send(
        html.page(
          "Access Denied",
          `<h1>Member Inquiry Result</h1>
          <div class="notice error" role="alert">
            <strong>Permission denied.</strong> Your operator role cannot view this restricted member.
          </div>
          <a class="button secondary" href="/members">Return to Member Inquiry</a>`,
        ),
      );
      return;
    }

    const slowNotice =
      member.id === "30003"
        ? `<div class="notice success" role="status">The delayed core response completed successfully.</div>`
        : "";

    response.send(
      html.page(
        "Member Account Summary",
        `<h1>Member Account Summary</h1>
        ${slowNotice}
        <table class="legacy" aria-label="Member profile">
          <tr><th>Member Number</th><td>${html.escape(member.id)}</td></tr>
          <tr><th>Member Name</th><td>${html.escape(member.name)}</td></tr>
          <tr><th>Status</th><td>${html.escape(member.status)}</td></tr>
        </table>
        <h2>Deposit Accounts</h2>
        <table class="legacy" aria-label="Deposit accounts">
          <tr><th>Account Type</th><th>Account Number</th><th>Current Balance</th></tr>
          <tr>
            <td>Savings</td>
            <td>${html.escape(member.maskedAccount)}</td>
            <td data-field="savings-balance">${html.escape(member.savingsBalance)}</td>
          </tr>
        </table>
        <div class="actions">
          <a class="button" href="/members/${encodeURIComponent(member.id)}/subaccounts/new">Open New Sub-Account</a>
          <a class="button secondary" href="/members">New Search</a>
        </div>`,
      ),
    );
  });

  app.get("/members/:memberId/subaccounts/new", (request, response) => {
    const member = demoMembers[request.params.memberId];
    if (!member || member.status !== "Active") {
      response.redirect("/members");
      return;
    }

    response.send(
      html.page(
        "Open Sub-Account",
        `<h1>Open New Sub-Account</h1>
        <div class="notice warning">Review is reversible. Final submission creates a real record and requires human approval.</div>
        <form method="post" action="/members/${encodeURIComponent(member.id)}/subaccounts/review">
          <table class="legacy" aria-label="Sub-account application">
            <tr><th><label for="product">Product</label></th><td><select id="product" name="product"><option value="">Select…</option><option value="holiday">Holiday Savings</option><option value="money-market">Money Market</option></select></td></tr>
            <tr><th><label for="nickname">Nickname</label></th><td><input id="nickname" name="nickname" maxlength="30" /></td></tr>
          </table>
          <div class="actions"><button type="submit">Continue to Review</button><a class="button secondary" href="/members/${encodeURIComponent(member.id)}">Cancel</a></div>
        </form>`,
      ),
    );
  });

  app.post("/members/:memberId/subaccounts/review", (request, response) => {
    const member = demoMembers[request.params.memberId];
    const product =
      typeof request.body.product === "string" ? request.body.product : "";
    const nickname =
      typeof request.body.nickname === "string"
        ? request.body.nickname.trim()
        : "";
    if (!member || !product || !nickname) {
      response
        .status(422)
        .send(
          html.page(
            "Validation Error",
            `<h1>Open New Sub-Account</h1><div class="notice error" role="alert">Validation error: product and nickname are required.</div><a class="button secondary" href="/members/${encodeURIComponent(request.params.memberId)}/subaccounts/new">Correct Application</a>`,
          ),
        );
      return;
    }

    response.send(
      html.page(
        "Review Sub-Account",
        `<h1>Review New Sub-Account</h1>
        <table class="legacy" aria-label="Application review">
          <tr><th>Member</th><td>${html.escape(member.name)}</td></tr>
          <tr><th>Product</th><td>${html.escape(product)}</td></tr>
          <tr><th>Nickname</th><td>${html.escape(nickname)}</td></tr>
        </table>
        <div class="notice warning"><strong>Risky action:</strong> submitting creates the account.</div>
        <button type="button" onclick="document.querySelector('.modal-backdrop').hidden = false">Submit Account</button>
        <div class="modal-backdrop" hidden>
          <section class="modal" role="dialog" aria-modal="true" aria-labelledby="approval-title">
            <h2 id="approval-title">Human approval required</h2>
            <p>The training application will not create an account automatically. An authorized operator must approve or cancel.</p>
            <button type="button" onclick="this.closest('.modal-backdrop').hidden = true">Cancel Submission</button>
          </section>
        </div>`,
      ),
    );
  });

  app.get("/session/expired", (_request, response) => {
    response.status(401).send(
      html.page(
        "Session Expired",
        `<h1>Session Expired</h1>
        <div class="notice error" role="alert">Your session has expired. An operator must sign in again before automation can continue.</div>
        <a class="button" href="/session/restore">Simulate Operator Sign-In</a>`,
      ),
    );
  });

  app.get("/session/expire-next", (_request, response) => {
    response.setHeader(
      "Set-Cookie",
      "trainingExpireNext=1; Path=/; HttpOnly; SameSite=Strict",
    );
    response.redirect("/members");
  });

  app.get("/session/restore", (_request, response) => {
    response.setHeader(
      "Set-Cookie",
      "trainingExpireNext=0; Path=/; HttpOnly; SameSite=Strict",
    );
    response.redirect("/members");
  });

  return app;
};

export const startLegacyApp = (port: number): Promise<Server> =>
  new Promise((resolve, reject) => {
    const server = createLegacyApp().listen(port, "127.0.0.1", () =>
      resolve(server),
    );
    server.once("error", reject);
  });
