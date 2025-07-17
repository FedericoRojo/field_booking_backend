export interface QueryResult {
  rows: any[];
  rowCount: number; 
}

export interface QueryRunner {
  query: (sql: string, params?: any[]) => Promise<QueryResult>;
}
