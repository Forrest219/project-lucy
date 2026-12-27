// Public read model. Never carry SQL, audit identities, raw profile samples or a client-supplied expression.
export type JoinEvidence = "foreign_key" | "audit_sql" | "naming" | "stored";
export type JoinSuggestion = {
  id: string;
  target: string;
  targetSchema: string;
  sourceColumn: string;
  targetColumn: string;
  relationship: "many_to_one" | "one_to_many" | "one_to_one" | null;
  sampleBased: boolean;
  fanOutRisk: boolean;
  evidence: JoinEvidence[];
};
export type JoinSuggestionList = {
  revision: string;
  suggestions: JoinSuggestion[];
  auditUnavailable: boolean;
};
