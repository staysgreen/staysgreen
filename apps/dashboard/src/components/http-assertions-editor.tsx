"use client";

import { X } from "lucide-react";
import {
  Button,
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@staysgreen/ui";
import {
  type AssertionRow,
  type AssertionRowErrors,
  type AssertionType,
  type HeaderOperator,
  type JsonPathOperator,
  type JsonValueKind,
  ASSERTION_LIMITS,
  MAX_HTTP_ASSERTIONS,
  createEmptyAssertionRow,
  headerNeedsValue,
  jsonPathNeedsValue,
} from "@/lib/assertions";

const TYPE_LABELS: Record<AssertionType, string> = {
  json_path: "JSON path",
  header: "Response header",
  body_regex: "Body regex",
  body_size: "Body size",
};

const JSON_OPERATOR_LABELS: Record<JsonPathOperator, string> = {
  equals: "equals",
  not_equals: "not equals",
  contains: "contains",
  exists: "exists",
  not_exists: "not exists",
};

const HEADER_OPERATOR_LABELS: Record<HeaderOperator, string> = {
  equals: "equals",
  contains: "contains",
  exists: "exists",
  not_exists: "not exists",
};

interface HttpAssertionsEditorProps {
  rows: AssertionRow[];
  onChange: (rows: AssertionRow[]) => void;
  errors: Record<string, AssertionRowErrors>;
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1 text-[12px] text-down-text">
      {message}
    </p>
  );
}

export default function HttpAssertionsEditor({ rows, onChange, errors }: HttpAssertionsEditorProps) {
  function updateRow(id: string, patch: Partial<AssertionRow>) {
    onChange(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  function removeRow(id: string) {
    onChange(rows.filter((row) => row.id !== id));
  }

  function addRow() {
    if (rows.length >= MAX_HTTP_ASSERTIONS) return;
    onChange([...rows, createEmptyAssertionRow()]);
  }

  return (
    <div className="space-y-3" data-testid="http-assertions-editor">
      {rows.length === 0 ? (
        <div className="rounded-md border border-dashed border-border px-3 py-3 text-[12px] text-muted-foreground">
          No response assertions yet. Add one to verify a JSON field, response
          header, body pattern or body size.
        </div>
      ) : (
        rows.map((row, index) => {
          const rowErrors = errors[row.id] ?? {};
          const fieldPrefix = `assertion-${row.id}`;
          const errorId = (field: string) => `${fieldPrefix}-${field}-error`;
          return (
            <div
              key={row.id}
              data-testid="assertion-row"
              data-assertion-type={row.type}
              className="rounded-md border border-border bg-muted/20 p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="shrink-0 text-[12px] font-medium text-muted-foreground">
                  Assertion {index + 1}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="ml-auto text-muted-foreground hover:text-destructive dark:hover:text-destructive sm:order-3"
                  aria-label={`Remove assertion ${index + 1}`}
                  onClick={() => removeRow(row.id)}
                >
                  <X aria-hidden="true" />
                  Remove
                </Button>
                <div className="w-full sm:order-2 sm:w-44">
                  <Select
                    value={row.type}
                    onValueChange={(value) => updateRow(row.id, { type: value as AssertionType })}
                  >
                    <SelectTrigger
                      aria-label={`Assertion ${index + 1} type`}
                      className="w-full"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(TYPE_LABELS) as AssertionType[]).map((type) => (
                        <SelectItem key={type} value={type}>
                          {TYPE_LABELS[type]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="mt-3 space-y-3">
                {row.type === "json_path" && (
                  <>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                      <div className="min-w-0">
                        <Label htmlFor={`${fieldPrefix}-path`} className="text-[12.5px]">
                          Path
                        </Label>
                        <Input
                          id={`${fieldPrefix}-path`}
                          value={row.path}
                          onChange={(e) => updateRow(row.id, { path: e.target.value })}
                          placeholder="$.data.status"
                          maxLength={ASSERTION_LIMITS.pathMaxLength}
                          aria-invalid={Boolean(rowErrors.path)}
                          aria-describedby={rowErrors.path ? errorId("path") : undefined}
                          className="mt-1.5 font-mono text-[13px]"
                        />
                        <FieldError id={errorId("path")} message={rowErrors.path} />
                      </div>
                      <div className="min-w-0">
                        <Label htmlFor={`${fieldPrefix}-json-operator`} className="text-[12.5px]">
                          Operator
                        </Label>
                        <Select
                          value={row.jsonOperator}
                          onValueChange={(value) =>
                            updateRow(row.id, { jsonOperator: value as JsonPathOperator })
                          }
                        >
                          <SelectTrigger id={`${fieldPrefix}-json-operator`} className="mt-1.5 w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {(Object.keys(JSON_OPERATOR_LABELS) as JsonPathOperator[]).map((op) => (
                              <SelectItem key={op} value={op}>
                                {JSON_OPERATOR_LABELS[op]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    {jsonPathNeedsValue(row.jsonOperator) && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
                        <div className="min-w-0">
                          <Label htmlFor={`${fieldPrefix}-value-kind`} className="text-[12.5px]">
                            Expected type
                          </Label>
                          <Select
                            value={row.jsonValueKind}
                            onValueChange={(value) => {
                              const kind = value as JsonValueKind;
                              if (
                                kind === "boolean" &&
                                row.jsonValue !== "true" &&
                                row.jsonValue !== "false"
                              ) {
                                updateRow(row.id, { jsonValueKind: kind, jsonValue: "true" });
                              } else {
                                updateRow(row.id, { jsonValueKind: kind });
                              }
                            }}
                          >
                            <SelectTrigger id={`${fieldPrefix}-value-kind`} className="mt-1.5 w-full">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="string">String</SelectItem>
                              <SelectItem value="number">Number</SelectItem>
                              <SelectItem value="boolean">Boolean</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="min-w-0">
                          <Label htmlFor={`${fieldPrefix}-value`} className="text-[12.5px]">
                            Expected value
                          </Label>
                          {row.jsonValueKind === "boolean" ? (
                            <Select
                              value={row.jsonValue === "false" ? "false" : "true"}
                              onValueChange={(value) => updateRow(row.id, { jsonValue: value })}
                            >
                              <SelectTrigger id={`${fieldPrefix}-value`} className="mt-1.5 w-full">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="true">true</SelectItem>
                                <SelectItem value="false">false</SelectItem>
                              </SelectContent>
                            </Select>
                          ) : (
                            <Input
                              id={`${fieldPrefix}-value`}
                              type={row.jsonValueKind === "number" ? "number" : "text"}
                              step={row.jsonValueKind === "number" ? "any" : undefined}
                              inputMode={row.jsonValueKind === "number" ? "decimal" : undefined}
                              value={row.jsonValue}
                              onChange={(e) => updateRow(row.id, { jsonValue: e.target.value })}
                              placeholder={row.jsonValueKind === "number" ? "200" : "ok"}
                              maxLength={ASSERTION_LIMITS.valueMaxLength}
                              aria-invalid={Boolean(rowErrors.value)}
                              aria-describedby={rowErrors.value ? errorId("value") : undefined}
                              className={
                                row.jsonValueKind === "number"
                                  ? "mt-1.5 font-mono text-[13px]"
                                  : "mt-1.5 text-[13px]"
                              }
                            />
                          )}
                          <FieldError id={errorId("value")} message={rowErrors.value} />
                        </div>
                      </div>
                    )}
                  </>
                )}

                {row.type === "header" && (
                  <>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
                      <div className="min-w-0">
                        <Label htmlFor={`${fieldPrefix}-header-name`} className="text-[12.5px]">
                          Header name
                        </Label>
                        <Input
                          id={`${fieldPrefix}-header-name`}
                          value={row.headerName}
                          onChange={(e) => updateRow(row.id, { headerName: e.target.value })}
                          placeholder="Content-Type"
                          maxLength={ASSERTION_LIMITS.headerNameMaxLength}
                          aria-invalid={Boolean(rowErrors.headerName)}
                          aria-describedby={rowErrors.headerName ? errorId("headerName") : undefined}
                          className="mt-1.5 font-mono text-[13px]"
                        />
                        <FieldError id={errorId("headerName")} message={rowErrors.headerName} />
                      </div>
                      <div className="min-w-0">
                        <Label htmlFor={`${fieldPrefix}-header-operator`} className="text-[12.5px]">
                          Operator
                        </Label>
                        <Select
                          value={row.headerOperator}
                          onValueChange={(value) =>
                            updateRow(row.id, { headerOperator: value as HeaderOperator })
                          }
                        >
                          <SelectTrigger id={`${fieldPrefix}-header-operator`} className="mt-1.5 w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {(Object.keys(HEADER_OPERATOR_LABELS) as HeaderOperator[]).map((op) => (
                              <SelectItem key={op} value={op}>
                                {HEADER_OPERATOR_LABELS[op]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    {headerNeedsValue(row.headerOperator) && (
                      <div className="min-w-0">
                        <Label htmlFor={`${fieldPrefix}-header-value`} className="text-[12.5px]">
                          Expected value
                        </Label>
                        <Input
                          id={`${fieldPrefix}-header-value`}
                          value={row.headerValue}
                          onChange={(e) => updateRow(row.id, { headerValue: e.target.value })}
                          placeholder="application/json"
                          maxLength={ASSERTION_LIMITS.headerValueMaxLength}
                          aria-invalid={Boolean(rowErrors.headerValue)}
                          aria-describedby={rowErrors.headerValue ? errorId("headerValue") : undefined}
                          className="mt-1.5 font-mono text-[13px]"
                        />
                        <FieldError id={errorId("headerValue")} message={rowErrors.headerValue} />
                      </div>
                    )}
                  </>
                )}

                {row.type === "body_regex" && (
                  <>
                    <div className="min-w-0">
                      <Label htmlFor={`${fieldPrefix}-pattern`} className="text-[12.5px]">
                        Pattern
                      </Label>
                      <Input
                        id={`${fieldPrefix}-pattern`}
                        value={row.regexPattern}
                        onChange={(e) => updateRow(row.id, { regexPattern: e.target.value })}
                        placeholder={'"status"\\s*:\\s*"ok"'}
                        maxLength={ASSERTION_LIMITS.regexPatternMaxLength}
                        aria-invalid={Boolean(rowErrors.pattern)}
                        aria-describedby={rowErrors.pattern ? errorId("pattern") : undefined}
                        className="mt-1.5 font-mono text-[13px]"
                      />
                      <FieldError id={errorId("pattern")} message={rowErrors.pattern} />
                    </div>
                    <label
                      htmlFor={`${fieldPrefix}-ignore-case`}
                      className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted-foreground"
                    >
                      <Checkbox
                        id={`${fieldPrefix}-ignore-case`}
                        checked={row.regexIgnoreCase}
                        onCheckedChange={(checked) =>
                          updateRow(row.id, { regexIgnoreCase: checked === true })
                        }
                      />
                      Ignore case (<span className="font-mono">i</span> flag)
                    </label>
                  </>
                )}

                {row.type === "body_size" && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="min-w-0">
                      <Label htmlFor={`${fieldPrefix}-min-bytes`} className="text-[12.5px]">
                        Minimum bytes
                      </Label>
                      <Input
                        id={`${fieldPrefix}-min-bytes`}
                        type="number"
                        min={0}
                        max={ASSERTION_LIMITS.bodySizeMaxBound}
                        step={1}
                        value={row.minBytes}
                        onChange={(e) => updateRow(row.id, { minBytes: e.target.value })}
                        placeholder="Any"
                        aria-invalid={Boolean(rowErrors.minBytes)}
                        aria-describedby={rowErrors.minBytes ? errorId("minBytes") : undefined}
                        className="mt-1.5 font-mono text-[13px]"
                      />
                      <FieldError id={errorId("minBytes")} message={rowErrors.minBytes} />
                    </div>
                    <div className="min-w-0">
                      <Label htmlFor={`${fieldPrefix}-max-bytes`} className="text-[12.5px]">
                        Maximum bytes
                      </Label>
                      <Input
                        id={`${fieldPrefix}-max-bytes`}
                        type="number"
                        min={0}
                        max={ASSERTION_LIMITS.bodySizeMaxBound}
                        step={1}
                        value={row.maxBytes}
                        onChange={(e) => updateRow(row.id, { maxBytes: e.target.value })}
                        placeholder="Any"
                        aria-invalid={Boolean(rowErrors.maxBytes)}
                        aria-describedby={rowErrors.maxBytes ? errorId("maxBytes") : undefined}
                        className="mt-1.5 font-mono text-[13px]"
                      />
                      <FieldError id={errorId("maxBytes")} message={rowErrors.maxBytes} />
                    </div>
                  </div>
                )}

                <FieldError id={errorId("general")} message={rowErrors.general} />
              </div>
            </div>
          );
        })
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={rows.length >= MAX_HTTP_ASSERTIONS}
          onClick={addRow}
          data-testid="add-assertion"
        >
          + Add assertion
        </Button>
        <span className="text-[12px] text-muted-foreground">
          {rows.length}/{MAX_HTTP_ASSERTIONS} assertions
        </span>
      </div>
    </div>
  );
}
