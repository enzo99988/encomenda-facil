export type DataSourceMode = "local" | "supabase";

/**
 * Nesta etapa, o aplicativo opera exclusivamente em Modo Local persistente no navegador
 * (IndexedDB com fallback seguro), sem qualquer chamada de rede, sessão ou dependência do Supabase.
 * A estrutura `supabase` permanece isolada e preservada para uma etapa futura de reconexão.
 */
export const ACTIVE_DATA_MODE: DataSourceMode = "local";

let testDataSourceOverride: DataSourceMode | undefined = undefined;

/**
 * Apenas para suíte de testes automatizados (node:test).
 */
export function setDataSourceModeForTest(mode: DataSourceMode | undefined): void {
  testDataSourceOverride = mode;
}

export function getActiveDataSourceMode(): DataSourceMode {
  return testDataSourceOverride ?? ACTIVE_DATA_MODE;
}

export const isLocalDataMode = (): boolean => getActiveDataSourceMode() === "local";

export const DEFAULT_LOCAL_ACCOUNT_ID = "00000000-0000-4000-8000-000000000001";
