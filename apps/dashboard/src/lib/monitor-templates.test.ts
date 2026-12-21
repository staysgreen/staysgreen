import { describe, expect, it } from "vitest";
import {
  BLANK_MONITOR_FORM_VALUES,
  MONITOR_INTERVAL_OPTIONS,
  MONITOR_TEMPLATES,
  MONITOR_TEMPLATE_IDS,
  MONITOR_TIMEOUT_OPTIONS,
  getMonitorTemplate,
  needsAdvancedHttp,
  parseTemplateId,
  resolveMonitorFormValues,
} from "./monitor-templates";

describe("MONITOR_TEMPLATES definitions", () => {
  it("defines the expected six templates with unique ids", () => {
    expect(MONITOR_TEMPLATES.map((t) => t.id)).toEqual([...MONITOR_TEMPLATE_IDS]);
    expect(new Set(MONITOR_TEMPLATE_IDS).size).toBe(MONITOR_TEMPLATE_IDS.length);
    expect(MONITOR_TEMPLATES.map((t) => t.id)).toEqual([
      "website",
      "api-health",
      "tcp-service",
      "ssl-expiry",
      "dns-record",
      "heartbeat",
    ]);
  });

  it("has complete typed fields for every template", () => {
    for (const template of MONITOR_TEMPLATES) {
      expect(template.name.length).toBeGreaterThan(0);
      expect(template.tagline.length).toBeGreaterThan(0);
      expect(template.description.length).toBeGreaterThan(0);
      expect(template.notes.length).toBeGreaterThan(0);
      expect(template.defaults.type).toBe(template.type);
      expect(template.icon.length).toBeGreaterThan(0);
    }
  });

  it("only uses form-selectable interval and timeout values", () => {
    const intervals = new Set<string>(MONITOR_INTERVAL_OPTIONS.map((o) => o.value));
    const timeouts = new Set<string>(MONITOR_TIMEOUT_OPTIONS.map((o) => o.value));
    for (const template of MONITOR_TEMPLATES) {
      const values = resolveMonitorFormValues(template.id);
      expect(intervals.has(values.intervalSeconds), `${template.id} interval`).toBe(true);
      expect(timeouts.has(values.timeoutSeconds), `${template.id} timeout`).toBe(true);
      expect(intervals.has("10")).toBe(true);
    }
  });

  it("covers each monitor type across the library", () => {
    const types = new Set(MONITOR_TEMPLATES.map((t) => t.type));
    expect(types).toEqual(new Set(["http", "tcp", "ssl", "dns", "push"]));
  });
});

describe("template prefill mapping", () => {
  it("returns fresh blank defaults when no template is selected", () => {
    const values = resolveMonitorFormValues(null);
    expect(values).toEqual(BLANK_MONITOR_FORM_VALUES);
    expect(values).not.toBe(BLANK_MONITOR_FORM_VALUES);
    values.httpHeaders.push({ name: "X-Test", value: "1" });
    expect(BLANK_MONITOR_FORM_VALUES.httpHeaders).toEqual([]);
    expect(resolveMonitorFormValues(undefined)).toEqual(BLANK_MONITOR_FORM_VALUES);
  });

  it("prefills the website template", () => {
    const values = resolveMonitorFormValues("website");
    expect(values).toMatchObject({
      type: "http",
      name: "Website",
      intervalSeconds: "60",
      timeoutSeconds: "30",
      failureThreshold: "3",
      httpMethod: "GET",
      httpExpectedStatus: "",
      target: "",
    });
    // blank form kept for the fields a template does not touch
    expect(values.keyword).toBe("");
    expect(values.dnsRecordType).toBe("A");
    expect(values.expiryReminderDays).toBe("30");
  });

  it("prefills the API health template once, never mutating shared data", () => {
    const first = resolveMonitorFormValues("api-health");
    expect(first).toMatchObject({
      type: "http",
      name: "API health",
      intervalSeconds: "60",
      timeoutSeconds: "10",
      failureThreshold: "3",
      httpMethod: "GET",
      httpExpectedStatus: "200",
      keyword: '"status":"ok"',
    });
    first.keyword = "changed";
    first.httpHeaders.push({ name: "X", value: "y" });
    const second = resolveMonitorFormValues("api-health");
    expect(second.keyword).toBe('"status":"ok"');
    expect(second.httpHeaders).toEqual([]);
  });

  it("prefills the TCP service template with host/port defaults", () => {
    const values = resolveMonitorFormValues("tcp-service");
    expect(values).toMatchObject({
      type: "tcp",
      name: "TCP service",
      port: "5432",
      intervalSeconds: "60",
      timeoutSeconds: "10",
      failureThreshold: "3",
    });
  });

  it("prefills the SSL expiry template", () => {
    const values = resolveMonitorFormValues("ssl-expiry");
    expect(values).toMatchObject({
      type: "ssl",
      name: "SSL certificate",
      expiryReminderDays: "30",
      intervalSeconds: "3600",
      timeoutSeconds: "30",
      failureThreshold: "2",
      ignoreTlsErrors: false,
    });
  });

  it("prefills the DNS record template", () => {
    const values = resolveMonitorFormValues("dns-record");
    expect(values).toMatchObject({
      type: "dns",
      name: "DNS record",
      dnsRecordType: "A",
      intervalSeconds: "300",
      timeoutSeconds: "10",
      failureThreshold: "2",
    });
  });

  it("prefills the heartbeat template with interval and grace", () => {
    const values = resolveMonitorFormValues("heartbeat");
    expect(values).toMatchObject({
      type: "push",
      name: "Heartbeat",
      intervalSeconds: "3600",
      timeoutSeconds: "30",
      failureThreshold: "1",
      graceSeconds: "300",
      target: "",
    });
  });
});

describe("parseTemplateId / getMonitorTemplate", () => {
  it("accepts known ids and rejects everything else", () => {
    expect(parseTemplateId("api-health")).toBe("api-health");
    expect(parseTemplateId("website")).toBe("website");
    expect(parseTemplateId("unknown")).toBeNull();
    expect(parseTemplateId("")).toBeNull();
    expect(parseTemplateId(null)).toBeNull();
    expect(parseTemplateId(undefined)).toBeNull();
    expect(parseTemplateId(["website"])).toBeNull();
    expect(parseTemplateId(42)).toBeNull();
  });

  it("resolves templates by id", () => {
    expect(getMonitorTemplate("heartbeat")?.type).toBe("push");
    expect(getMonitorTemplate("nope")).toBeNull();
    expect(getMonitorTemplate(null)).toBeNull();
  });
});

describe("needsAdvancedHttp", () => {
  it("expands for templates that use status/keyword or non-default HTTP fields", () => {
    expect(needsAdvancedHttp(resolveMonitorFormValues("api-health"))).toBe(true);
    expect(needsAdvancedHttp(resolveMonitorFormValues("website"))).toBe(false);
    expect(needsAdvancedHttp(resolveMonitorFormValues("tcp-service"))).toBe(false);
    expect(needsAdvancedHttp(resolveMonitorFormValues(null))).toBe(false);
  });

  it("detects each advanced field individually", () => {
    const base = resolveMonitorFormValues(null);
    expect(needsAdvancedHttp({ ...base, httpMethod: "POST" })).toBe(true);
    expect(
      needsAdvancedHttp({ ...base, httpHeaders: [{ name: "Authorization", value: "x" }] }),
    ).toBe(true);
    expect(needsAdvancedHttp({ ...base, httpBody: "{}" })).toBe(true);
    expect(needsAdvancedHttp({ ...base, httpExpectedStatus: "2xx" })).toBe(true);
  });
});
