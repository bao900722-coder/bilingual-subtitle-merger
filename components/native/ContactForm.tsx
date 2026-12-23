"use client";

// The contact form. A client component because it posts to the Worker's
// contact store and reports the outcome in its status line: a stored message
// clears the fields, any failure keeps what the visitor wrote so a retry
// needs no retyping. Every word the form writes itself comes from
// lib/ui-strings.ts via the page; the fields' names follow the composition.
import { useState, type FormEvent } from "react";
import type { UiStrings } from "../../lib/ui-strings";

type SendState = "idle" | "sending" | "sent" | "error";

export function ContactForm({ t, path }: { t: UiStrings; path: string }) {
  const [state, setState] = useState<SendState>("idle");
  const [error, setError] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === "sending") return;
    const form = event.currentTarget;
    const message = String(new FormData(form).get("message") ?? "");
    setState("sending");
    setError("");
    try {
      const data = new FormData(form);
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: String(data.get("name") ?? ""),
          email: String(data.get("email") ?? ""),
          message,
          path,
        }),
      });
      if (response.ok) {
        setState("sent");
        form.reset();
        return;
      }
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      setError(
        body.error === "rate_limited"
          ? t.contactRateLimited
          : body.error === "storage_unavailable"
            ? t.contactStorageUnavailable
            : body.error === "invalid_input" && message.trim().length < 20
              ? t.contactShort
              : t.contactFail,
      );
      setState("error");
    } catch {
      setError(t.contactFail);
      setState("error");
    }
  }

  return (
    <form className="ss-contact-form" data-shipsite-contact onSubmit={onSubmit} aria-busy={state === "sending"}>
      <div className="ss-form-field">
        <label htmlFor="contact-name">{t.contactName}</label>
        <input id="contact-name" name="name" type="text" autoComplete="name" maxLength={200} />
      </div>
      <div className="ss-form-field">
        <label htmlFor="contact-email">{t.contactEmail}</label>
        <input id="contact-email" name="email" type="email" autoComplete="email" required maxLength={320} />
      </div>
      <div className="ss-form-field">
        <label htmlFor="contact-message">{t.contactMessage}</label>
        <textarea id="contact-message" name="message" rows={7} required maxLength={5000} />
      </div>
      <button className="ss-primary ss-contact-send" type="submit" disabled={state === "sending"}>
        {state === "sending" ? t.contactSending : t.contactSend}
      </button>
      <p
        className={"ss-contact-status" + (state === "sent" ? " is-ok" : state === "error" ? " is-bad" : "")}
        data-shipsite-status
        role="status"
        aria-live="polite"
        aria-label={t.contactStatusAria}
      >
        {state === "sent" ? t.contactStored : state === "error" ? error : ""}
      </p>
    </form>
  );
}
