import { describe, expect, it } from "vitest";
import { loginFormErrorMessage, loginTransportMessage } from "@/lib/login-form-error";

describe("loginFormErrorMessage", () => {
  const fallback = "Die Anmeldung konnte nicht abgeschlossen werden.";

  it("explains the observed WebView failure and other known network messages in German", () => {
    for (const raw of ["Failed to fetch", "Load failed", "Network request failed",
      "NetworkError when attempting to fetch resource."]) {
      expect(loginFormErrorMessage(new TypeError(raw), fallback)).toBe(loginTransportMessage);
    }
    expect(loginFormErrorMessage(new Error("Failed to fetch"), fallback)).toBe(loginTransportMessage);
  });

  it("preserves actual server errors and does not infer a transport error from a longer message", () => {
    const rejection = Object.assign(new Error("Failed to fetch"), { data: { code: "UNAUTHORIZED" } });
    expect(loginFormErrorMessage(rejection, fallback)).toBe("Failed to fetch");
    expect(loginFormErrorMessage(new Error("E-Mail oder Passwort ist falsch."), fallback))
      .toBe("E-Mail oder Passwort ist falsch.");
    expect(loginFormErrorMessage(new Error("Provider failed to fetch configuration."), fallback))
      .toBe("Provider failed to fetch configuration.");
  });

  it("uses the supplied fallback when there is no usable error message", () => {
    expect(loginFormErrorMessage(null, fallback)).toBe(fallback);
    expect(loginFormErrorMessage(new Error("  "), fallback)).toBe(fallback);
  });
});
