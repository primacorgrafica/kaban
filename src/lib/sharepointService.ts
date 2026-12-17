import { getSharePointAccessToken, getActiveMicrosoftAccount, AZURE_CLIENT_ID } from "./msalClient";
import { supabase } from "@/integrations/supabase/client";
import JSZip from "jszip";
import type {
  DriveItemResponse,
  SharePointFolderInfo,
} from "@/types/sharepoint";
import type { InspecaoFoto } from "@/types/inspecao";

// Sistema de Diagnóstico e Logs em Tempo Real do SharePoint
export interface SharePointLogEntry {
  id: string;
  timestamp: string;
  level: "info" | "warn" | "error" | "success";
  message: string;
  details?: any;
}

const MAX_LOG_ENTRIES = 60;
let sharepointLogs: SharePointLogEntry[] = [];
const logListeners = new Set<(logs: SharePointLogEntry[]) => void>();

export function addSharePointLog(
  level: "info" | "warn" | "error" | "success",
  message: string,
  details?: any
): void {
  const entry: SharePointLogEntry = {
    id: `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    timestamp: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    level,
    message,
    details,
  };
  sharepointLogs = [entry, ...sharepointLogs.slice(0, MAX_LOG_ENTRIES - 1)];
  logListeners.forEach((fn) => {
    try {
      fn(sharepointLogs);
    } catch (_) {}
  });

  if (level === "error") {
    console.error(`[SharePoint] ${message}`, details || "");
  } else if (level === "warn") {
    console.warn(`[SharePoint] ${message}`, details || "");
  } else {
    console.info(`[SharePoint] ${message}`, details || "");
  }
}

export function getSharePointLogs(): SharePointLogEntry[] {
  return [...sharepointLogs];
}

export function clearSharePointLogs(): void {
  sharepointLogs = [];
  logListeners.forEach((fn) => {
    try {
      fn([]);
    } catch (_) {}
  });
}

export function subscribeSharePointLogs(fn: (logs: SharePointLogEntry[]) => void): () => void {
  logListeners.add(fn);
  fn([...sharepointLogs]);
  return () => {
    logListeners.delete(fn);
  };
}

// Configurações do SharePoint corporativo da Primacor
export const SHAREPOINT_HOSTNAME =
  import.meta.env.VITE_SHAREPOINT_HOSTNAME || "primacorgraficaeditora.sharepoint.com";

export const SHAREPOINT_SITE_PATH =
  import.meta.env.VITE_SHAREPOINT_SITE_PATH || "/sites/Produo_grupo";

export const SHAREPOINT_LIBRARY_NAME = "Documentos Compartilhados";
export const SHAREPOINT_ROOT_FOLDER = "KABAN";
export const SHAREPOINT_PROTOCOLOS_FOLDER = "PROTOCOLOS ENTREGAS";
export const SHAREPOINT_PROTOCOLOS_URL =
  "https://primacorgraficaeditora.sharepoint.com/sites/Produo_grupo/Documentos%20Compartilhados/Forms/AllItems.aspx?id=%2Fsites%2FProduo%5Fgrupo%2FDocumentos%20Compartilhados%2FPROTOCOLOS%20ENTREGAS&sortField=LinkFilename&isAscending=false&viewid=32c00a5e%2Dcce5%2D42f2%2Dafed%2D061024ee0ca4";

export const SHAREPOINT_INSPECAO_FOLDER = "INSPEÇÃO";
export const SHAREPOINT_INSPECAO_URL =
  "https://primacorgraficaeditora.sharepoint.com/:f:/r/sites/Produo_grupo/Documentos%20Compartilhados/INSPE%C3%87%C3%83O?d=wd979244de4954c1c8dd7b800b3911536&csf=1&web=1&e=DyMrHJ";

export const SHAREPOINT_EXPEDICAO_FOLDER = "EXPEDICAO";
export const SHAREPOINT_EXPEDICAO_URL =
  "https://primacorgraficaeditora.sharepoint.com/:f:/r/sites/Produo_grupo/Documentos%20Compartilhados/EXPEDICAO?d=w1dd9f898fe444ccda91f3a0d93dbebbd&csf=1&web=1&e=rWfMQL";

// Limite para upload direto simples (4 MB). Acima disso, usa Upload Session em chunks.
const DIRECT_UPLOAD_LIMIT_BYTES = 4 * 1024 * 1024;

// Tamanho do chunk para upload session: 5 MB (múltiplo exato de 320 KiB = 16 * 327.680 bytes)
const CHUNK_SIZE_BYTES = 5 * 1024 * 1024;

// Cache em memória de Site ID e Drive ID para evitar chamadas de descoberta repetidas
let cachedSiteId: string | null = null;
let cachedDriveId: string | null = null;
let cachedKabanFolderId: string | null = null;
let cachedProtocolosFolderId: string | null = null;
let cachedInspecaoFolderId: string | null = null;

/**
 * Limpa o cache em memória de Site ID e Drive ID (útil após concessão de novas permissões)
 */
export function resetSharePointCache(): void {
  cachedSiteId = null;
  cachedDriveId = null;
  cachedKabanFolderId = null;
  cachedProtocolosFolderId = null;
  cachedInspecaoFolderId = null;
}

/**
 * Formata o nome padronizado da pasta da O.S. no SharePoint.
 * Exemplo: "1045" ou "OS 1045" -> "OS-1045"
 */
export function formatOsFolderName(osIdentifier: string, osNumberDisplay?: string): string {
  const candidate = osNumberDisplay?.trim();
  if (candidate) {
    // Remove prefixos redundantes "OS-", "OS ", "OS."
    const cleanNumber = candidate.replace(/^OS[\s._-]*/i, "").trim();
    // Sanitiza caracteres proibidos no SharePoint (\ / : * ? " < > | # %)
    const sanitized = cleanNumber.replace(/[\/\\:*?"<>|#%]/g, "_").trim();
    if (sanitized) return `OS-${sanitized}`;
  }
  // Fallback para identificador persistente caso não haja número informado
  const fallback = osIdentifier.length > 8 ? osIdentifier.slice(0, 8) : osIdentifier;
  return `OS-${fallback}`;
}

/**
 * Resolve o Site ID e Drive ID do SharePoint corporativo via Microsoft Graph API
 */
export async function resolveSharePointSiteAndDrive(interactiveFallback = true): Promise<{ siteId: string; driveId: string }> {
  if (cachedSiteId && cachedDriveId) {
    return { siteId: cachedSiteId, driveId: cachedDriveId };
  }

  const token = await getSharePointAccessToken(interactiveFallback);

  // 1. Obter Site ID
  const cleanSitePath = SHAREPOINT_SITE_PATH.startsWith("/")
    ? SHAREPOINT_SITE_PATH
    : `/${SHAREPOINT_SITE_PATH}`;
  const siteUrl = `https://graph.microsoft.com/v1.0/sites/${SHAREPOINT_HOSTNAME}:${cleanSitePath}`;
  const siteRes = await fetch(siteUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });

  if (!siteRes.ok) {
    const errorBody = await siteRes.json().catch(() => ({}));
    const errorMsg = errorBody?.error?.message || siteRes.statusText;
    addSharePointLog("error", `Falha ao localizar site do SharePoint (${siteRes.status}): ${errorMsg}`);
    if (siteRes.status === 403 || siteRes.status === 401) {
      throw new Error(
        `Permissão negada no SharePoint (${siteRes.status}). O aplicativo "Kaban - Integração SharePoint" requer permissão no site "${SHAREPOINT_SITE_PATH}". Se usar Sites.Selected, o administrador precisa conceder acesso no site via PowerShell ou Graph API.`
      );
    }
    throw new Error(
      `Falha ao localizar site do SharePoint (${siteRes.status}): ${errorMsg}`
    );
  }

  const siteData = await siteRes.json();
  const foundSiteId = siteData.id;
  addSharePointLog("info", `Site SharePoint localizado: ${siteData.displayName || siteData.name} (ID: ${foundSiteId})`);

  // 2. Obter Drive ID (Documentos Compartilhados)
  // Tentativa 1: Endpoint canônico da biblioteca padrão do site (/drive)
  try {
    const defaultDriveUrl = `https://graph.microsoft.com/v1.0/sites/${foundSiteId}/drive`;
    const defaultDriveRes = await fetch(defaultDriveUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });

    if (defaultDriveRes.ok) {
      const defaultDriveData = await defaultDriveRes.json();
      if (defaultDriveData?.id) {
        cachedSiteId = foundSiteId;
        cachedDriveId = defaultDriveData.id;
        console.info("[SharePoint] Biblioteca padrão identificada via /drive:", {
          id: defaultDriveData.id,
          name: defaultDriveData.name,
        });
        return { siteId: cachedSiteId, driveId: cachedDriveId };
      }
    } else {
      const defaultErr = await defaultDriveRes.json().catch(() => ({}));
      console.warn("[SharePoint] /drive padrão retornou status", defaultDriveRes.status, defaultErr);
    }
  } catch (err) {
    console.warn("[SharePoint] Falha ao consultar /drive padrão:", err);
  }

  // Tentativa 2: Listar todas as bibliotecas de documentos do site (/drives)
  try {
    const drivesUrl = `https://graph.microsoft.com/v1.0/sites/${foundSiteId}/drives`;
    const drivesRes = await fetch(drivesUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });

    if (drivesRes.ok) {
      const drivesData = await drivesRes.json();
      const drives: Array<{ id: string; name: string }> = drivesData.value || [];

      // Localiza "Documentos Compartilhados" ou "Documentos" ou "Documents" ou primeira biblioteca
      const targetDrive =
        drives.find(
          (d) =>
            d.name?.toLowerCase() === "documentos compartilhados" ||
            d.name?.toLowerCase() === "documentos" ||
            d.name?.toLowerCase() === "documents"
        ) || drives[0];

      if (targetDrive?.id) {
        cachedSiteId = foundSiteId;
        cachedDriveId = targetDrive.id;
        console.info("[SharePoint] Biblioteca identificada via /drives:", targetDrive);
        return { siteId: cachedSiteId, driveId: cachedDriveId };
      }
    } else {
      const drivesErr = await drivesRes.json().catch(() => ({}));
      console.warn("[SharePoint] /drives retornou status", drivesRes.status, drivesErr);
    }
  } catch (err) {
    console.warn("[SharePoint] Falha ao consultar /drives:", err);
  }

  // Tentativa 3: Listas com biblioteca expandida (/lists?$expand=drive)
  try {
    const listsUrl = `https://graph.microsoft.com/v1.0/sites/${foundSiteId}/lists?$expand=drive($select=id,name)`;
    const listsRes = await fetch(listsUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });

    if (listsRes.ok) {
      const listsData = await listsRes.json();
      const listsWithDrives = (listsData.value || []).filter((l: any) => l.drive && l.drive.id);
      const targetList =
        listsWithDrives.find(
          (l: any) =>
            l.name?.toLowerCase() === "documentos compartilhados" ||
            l.displayName?.toLowerCase() === "documentos compartilhados" ||
            l.name?.toLowerCase() === "documentos" ||
            l.displayName?.toLowerCase() === "documentos" ||
            l.name?.toLowerCase() === "documents"
        ) || listsWithDrives[0];

      if (targetList?.drive?.id) {
        cachedSiteId = foundSiteId;
        cachedDriveId = targetList.drive.id;
        console.info("[SharePoint] Biblioteca identificada via /lists expand:", targetList.drive);
        return { siteId: cachedSiteId, driveId: cachedDriveId };
      }
    }
  } catch (err) {
    console.warn("[SharePoint] Falha ao consultar /lists:", err);
  }

  // Se nenhuma biblioteca foi localizada após todas as tentativas
  throw new Error(
    `Nenhuma biblioteca de documentos acessível no site "${siteData.displayName || SHAREPOINT_SITE_PATH}". ` +
    `Se o aplicativo utiliza "Sites.Selected", um administrador do Microsoft 365 precisa conceder permissão de escrita (Write) no site para o App ID "${AZURE_CLIENT_ID}".`
  );
}

/**
 * Garante que a pasta raiz KABAN existe dentro de Documentos Compartilhados
 */
export async function ensureKabanRootFolder(): Promise<string> {
  if (cachedKabanFolderId) return cachedKabanFolderId;

  const { siteId, driveId } = await resolveSharePointSiteAndDrive();
  const token = await getSharePointAccessToken();

  // 1. Tenta obter pasta KABAN existente
  const checkUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/root:/${SHAREPOINT_ROOT_FOLDER}`;
  const checkRes = await fetch(checkUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });

  if (checkRes.ok) {
    const kabanData = await checkRes.json();
    cachedKabanFolderId = kabanData.id;
    return cachedKabanFolderId!;
  }

  // 2. Se não existir (404), cria a pasta raiz KABAN
  if (checkRes.status === 404) {
    const createUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/root/children`;
    const createRes = await fetch(createUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: SHAREPOINT_ROOT_FOLDER,
        folder: {},
        "@microsoft.graph.conflictBehavior": "fail",
      }),
    });

    if (createRes.ok) {
      const createdData = await createRes.json();
      cachedKabanFolderId = createdData.id;
      return cachedKabanFolderId!;
    }

    // Se houve concorrência e já foi criada (409)
    if (createRes.status === 409) {
      const retryRes = await fetch(checkUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (retryRes.ok) {
        const retryData = await retryRes.json();
        cachedKabanFolderId = retryData.id;
        return cachedKabanFolderId!;
      }
    }
  }

  throw new Error(`Não foi possível acessar ou criar a pasta raiz ${SHAREPOINT_ROOT_FOLDER} no SharePoint.`);
}

/**
 * Garante que a pasta 'PROTOCOLOS ENTREGAS' existe na raiz da biblioteca Documentos Compartilhados.
 * Busca com tolerância a espaços e codificação de URL via listagem da raiz do drive.
 */
export async function getOrCreateProtocolosFolder(interactiveFallback = true): Promise<SharePointFolderInfo> {
  const { siteId, driveId } = await resolveSharePointSiteAndDrive(interactiveFallback);

  if (cachedProtocolosFolderId) {
    return {
      folderId: cachedProtocolosFolderId,
      folderName: SHAREPOINT_PROTOCOLOS_FOLDER,
      folderWebUrl: SHAREPOINT_PROTOCOLOS_URL,
      siteId,
      driveId,
    };
  }

  const token = await getSharePointAccessToken(interactiveFallback);

  // 1. Lista os itens na raiz da biblioteca para localizar 'PROTOCOLOS ENTREGAS' com segurança (evitando problemas de codificação de URL com espaços)
  const listChildrenUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/root/children?$top=100`;
  const listRes = await fetch(listChildrenUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });

  if (listRes.ok) {
    const listData = await listRes.json();
    const items: Array<{ id: string; name: string; webUrl?: string; folder?: any }> = listData.value || [];
    const found = items.find(
      (item) => item.folder && item.name.trim().toLowerCase() === SHAREPOINT_PROTOCOLOS_FOLDER.toLowerCase()
    );

    if (found) {
      cachedProtocolosFolderId = found.id;
      addSharePointLog("info", `Pasta '${SHAREPOINT_PROTOCOLOS_FOLDER}' localizada no SharePoint (ID: ${found.id})`);
      return {
        folderId: found.id,
        folderName: found.name,
        folderWebUrl: found.webUrl || SHAREPOINT_PROTOCOLOS_URL,
        driveId,
        siteId,
      };
    }
  } else {
    const errBody = await listRes.json().catch(() => ({}));
    addSharePointLog("warn", `Não foi possível listar raiz da biblioteca (${listRes.status}): ${errBody?.error?.message || listRes.statusText}`);
  }

  // 2. Se não encontrou, tenta criar a pasta na raiz
  addSharePointLog("info", `Criando pasta '${SHAREPOINT_PROTOCOLOS_FOLDER}' na biblioteca do SharePoint...`);
  const createUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/root/children`;
  const createRes = await fetch(createUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: SHAREPOINT_PROTOCOLOS_FOLDER,
      folder: {},
      "@microsoft.graph.conflictBehavior": "fail",
    }),
  });

  if (createRes.ok) {
    const createdFolder: DriveItemResponse = await createRes.json();
    cachedProtocolosFolderId = createdFolder.id;
    addSharePointLog("success", `Pasta '${SHAREPOINT_PROTOCOLOS_FOLDER}' criada com sucesso no SharePoint!`);
    return {
      folderId: createdFolder.id,
      folderName: createdFolder.name,
      folderWebUrl: createdFolder.webUrl || SHAREPOINT_PROTOCOLOS_URL,
      driveId,
      siteId,
    };
  }

  // 3. Se deu conflito 409 (outra estação criou simultaneamente), refaz a busca
  if (createRes.status === 409) {
    const retryListRes = await fetch(listChildrenUrl, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (retryListRes.ok) {
      const listData = await retryListRes.json();
      const items: Array<{ id: string; name: string; webUrl?: string; folder?: any }> = listData.value || [];
      const found = items.find(
        (item) => item.folder && item.name.trim().toLowerCase() === SHAREPOINT_PROTOCOLOS_FOLDER.toLowerCase()
      );
      if (found) {
        cachedProtocolosFolderId = found.id;
        return {
          folderId: found.id,
          folderName: found.name,
          folderWebUrl: found.webUrl || SHAREPOINT_PROTOCOLOS_URL,
          driveId,
          siteId,
        };
      }
    }
  }

  const createErr = await createRes.json().catch(() => ({}));
  const errMsg = createErr?.error?.message || createRes.statusText;
  addSharePointLog("error", `Falha ao criar pasta '${SHAREPOINT_PROTOCOLOS_FOLDER}' no SharePoint: ${errMsg}`);
  throw new Error(`Falha ao preparar pasta '${SHAREPOINT_PROTOCOLOS_FOLDER}' no SharePoint: ${errMsg}`);
}

/**
 * Garante que a pasta 'INSPEÇÃO' existe na raiz da biblioteca Documentos Compartilhados.
 * Busca com tolerância a acentos e maiúsculas/minúsculas.
 */
export async function getOrCreateInspecaoFolder(interactiveFallback = true): Promise<SharePointFolderInfo> {
  const { siteId, driveId } = await resolveSharePointSiteAndDrive(interactiveFallback);

  if (cachedInspecaoFolderId) {
    return {
      folderId: cachedInspecaoFolderId,
      folderName: SHAREPOINT_INSPECAO_FOLDER,
      folderWebUrl: SHAREPOINT_INSPECAO_URL,
      siteId,
      driveId,
    };
  }

  const token = await getSharePointAccessToken(interactiveFallback);

  // 1. Lista os itens na raiz da biblioteca para localizar 'INSPEÇÃO'
  const listChildrenUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/root/children?$top=100`;
  const listRes = await fetch(listChildrenUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });

  if (listRes.ok) {
    const listData = await listRes.json();
    const items: Array<{ id: string; name: string; webUrl?: string; folder?: any }> = listData.value || [];
    const found = items.find(
      (item) =>
        item.folder &&
        (item.name.trim().toLowerCase() === "inspeção" ||
          item.name.trim().toLowerCase() === "inspecao" ||
          item.name.trim().toUpperCase() === "INSPEÇÃO" ||
          item.name.trim().toUpperCase() === "INSPECAO")
    );

    if (found) {
      cachedInspecaoFolderId = found.id;
      addSharePointLog("info", `Pasta '${SHAREPOINT_INSPECAO_FOLDER}' localizada no SharePoint (ID: ${found.id})`);
      return {
        folderId: found.id,
        folderName: found.name,
        folderWebUrl: found.webUrl || SHAREPOINT_INSPECAO_URL,
        driveId,
        siteId,
      };
    }
  } else {
    const errBody = await listRes.json().catch(() => ({}));
    addSharePointLog("warn", `Não foi possível listar raiz para localizar INSPEÇÃO (${listRes.status}): ${errBody?.error?.message || listRes.statusText}`);
  }

  // 2. Se não encontrou, cria a pasta na raiz
  addSharePointLog("info", `Criando pasta '${SHAREPOINT_INSPECAO_FOLDER}' na biblioteca do SharePoint...`);
  const createUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/root/children`;
  const createRes = await fetch(createUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: SHAREPOINT_INSPECAO_FOLDER,
      folder: {},
      "@microsoft.graph.conflictBehavior": "fail",
    }),
  });

  if (createRes.ok) {
    const createdFolder: DriveItemResponse = await createRes.json();
    cachedInspecaoFolderId = createdFolder.id;
    addSharePointLog("success", `Pasta '${SHAREPOINT_INSPECAO_FOLDER}' criada com sucesso no SharePoint!`);
    return {
      folderId: createdFolder.id,
      folderName: createdFolder.name,
      folderWebUrl: createdFolder.webUrl || SHAREPOINT_INSPECAO_URL,
      driveId,
      siteId,
    };
  }

  // 3. Em caso de 409 (conflito por criação simultânea), recupera a pasta existente
  if (createRes.status === 409) {
    const retryListRes = await fetch(listChildrenUrl, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (retryListRes.ok) {
      const listData = await retryListRes.json();
      const items: Array<{ id: string; name: string; webUrl?: string; folder?: any }> = listData.value || [];
      const found = items.find(
        (item) =>
          item.folder &&
          (item.name.trim().toLowerCase() === "inspeção" ||
            item.name.trim().toLowerCase() === "inspecao" ||
            item.name.trim().toUpperCase() === "INSPEÇÃO" ||
            item.name.trim().toUpperCase() === "INSPECAO")
      );
      if (found) {
        cachedInspecaoFolderId = found.id;
        return {
          folderId: found.id,
          folderName: found.name,
          folderWebUrl: found.webUrl || SHAREPOINT_INSPECAO_URL,
          driveId,
          siteId,
        };
      }
    }
  }

  const createErr = await createRes.json().catch(() => ({}));
  const errMsg = createErr?.error?.message || createRes.statusText;
  addSharePointLog("error", `Falha ao criar pasta '${SHAREPOINT_INSPECAO_FOLDER}' no SharePoint: ${errMsg}`);
  throw new Error(`Falha ao preparar pasta '${SHAREPOINT_INSPECAO_FOLDER}' no SharePoint: ${errMsg}`);
}

/**
 * Garante a subpasta da O.S. dentro de INSPEÇÃO: INSPEÇÃO/<numero-da-OS>
 */
export async function getOrCreateInspecaoOsFolder(
  osNumber: string,
  interactiveFallback = true
): Promise<SharePointFolderInfo> {
  const { siteId, driveId } = await resolveSharePointSiteAndDrive(interactiveFallback);
  const inspecaoFolder = await getOrCreateInspecaoFolder(interactiveFallback);
  const token = await getSharePointAccessToken(interactiveFallback);

  const cleanOs = osNumber.replace(/^#+/, "").trim() || "OS_GERAL";
  const folderName = cleanOs;

  // 1. Verifica se a subpasta da O.S. já existe
  const checkUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/items/${inspecaoFolder.folderId}:/${encodeURIComponent(
    folderName
  )}`;
  const checkRes = await fetch(checkUrl, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });

  if (checkRes.ok) {
    const folderData: DriveItemResponse = await checkRes.json();
    return {
      folderId: folderData.id,
      folderName: folderData.name,
      folderWebUrl: folderData.webUrl,
      driveId,
      siteId,
    };
  }

  // 2. Se não existir, cria a subpasta
  const createUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/items/${inspecaoFolder.folderId}/children`;
  const createRes = await fetch(createUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: folderName,
      folder: {},
      "@microsoft.graph.conflictBehavior": "fail",
    }),
  });

  if (createRes.ok) {
    const createdFolder: DriveItemResponse = await createRes.json();
    return {
      folderId: createdFolder.id,
      folderName: createdFolder.name,
      folderWebUrl: createdFolder.webUrl,
      driveId,
      siteId,
    };
  }

  if (createRes.status === 409) {
    const retryRes = await fetch(checkUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (retryRes.ok) {
      const folderData: DriveItemResponse = await retryRes.json();
      return {
        folderId: folderData.id,
        folderName: folderData.name,
        folderWebUrl: folderData.webUrl,
        driveId,
        siteId,
      };
    }
  }

  const errBody = await createRes.json().catch(() => ({}));
  const errMsg = errBody?.error?.message || createRes.statusText;
  throw new Error(`Falha ao criar subpasta da O.S. ${cleanOs} na Inspeção: ${errMsg}`);
}

/**
 * Comprime e redimensiona a foto no cliente antes do upload (máx 1600px de largura/altura)
 * Trata também imagens capturadas em celulares.
 */
export async function compressAndProcessImage(
  file: File,
  maxWidth = 1600,
  maxHeight = 1600,
  quality = 0.85
): Promise<{ file: File; previewUrl: string }> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;

      if (width > maxWidth || height > maxHeight) {
        if (width > height) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        } else {
          width = Math.round((width * maxHeight) / height);
          height = maxHeight;
        }
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (blob) {
              const baseName = file.name.replace(/\.[^/.]+$/, "");
              const convertedFile = new File([blob], `${baseName}.jpg`, {
                type: "image/jpeg",
                lastModified: Date.now(),
              });
              const previewUrl = URL.createObjectURL(convertedFile);
              URL.revokeObjectURL(objectUrl);
              resolve({ file: convertedFile, previewUrl });
            } else {
              resolve({ file, previewUrl: objectUrl });
            }
          },
          "image/jpeg",
          quality
        );
      } else {
        resolve({ file, previewUrl: objectUrl });
      }
    };

    img.onerror = () => {
      // Se não for possível decodificar no Canvas (ex.: HEIC sem codec no navegador Windows),
      // mantém o arquivo original e o preview do objectUrl
      resolve({ file, previewUrl: objectUrl });
    };

    img.src = objectUrl;
  });
}

/**
 * Formata o nome da foto de inspeção de forma única: <OS>_<AAAAMMDD-HHmmss>_<n>.<ext>
 */
export function formatInspecaoPhotoName(
  osNumber: string,
  index: number,
  originalExt = "jpg"
): string {
  const cleanOs = osNumber.replace(/^#+/, "").trim() || "OS";
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  const seconds = String(now.getSeconds()).padStart(2, "0");
  const timestamp = `${year}${month}${day}-${hours}${minutes}${seconds}`;
  const ext = originalExt.replace(/^\./, "").toLowerCase() || "jpg";
  return `${cleanOs}_${timestamp}_${index}.${ext}`;
}

/**
 * Envia uma foto da inspeção para a pasta INSPEÇÃO/<numero-da-OS> no SharePoint
 */
export async function uploadInspecaoPhotoToSharePoint(
  file: File,
  osNumber: string,
  index: number,
  onProgress?: (percent: number) => void,
  abortSignal?: AbortSignal,
  interactiveFallback = true
): Promise<{ driveItem: DriveItemResponse; folderInfo: SharePointFolderInfo; finalFile: File }> {
  // 1. Processa e comprime a foto
  const { file: processedFile } = await compressAndProcessImage(file);
  const ext = processedFile.name.split(".").pop() || "jpg";
  const uniqueName = formatInspecaoPhotoName(osNumber, index, ext);
  const namedFile = new File([processedFile], uniqueName, { type: processedFile.type });

  // 2. Garante a subpasta da O.S. dentro de INSPEÇÃO
  const osFolder = await getOrCreateInspecaoOsFolder(osNumber, interactiveFallback);

  // 3. Faz o upload
  const driveItem = await uploadFileToSharePoint(
    namedFile,
    osFolder,
    onProgress,
    abortSignal,
    interactiveFallback
  );

  return { driveItem, folderInfo: osFolder, finalFile: namedFile };
}

/**
 * Salva temporariamente a foto de inspeção no bucket 'comprovantes-entrega'
 * sem exigir autenticação Microsoft no celular/navegador do operador.
 */
export async function uploadInspecaoPhotoTemporary(
  orderId: string,
  file: File,
  osNumber: string,
  index: number
): Promise<{ success: boolean; filePath?: string; fileName?: string; finalFile?: File; error?: string }> {
  try {
    const { file: processedFile } = await compressAndProcessImage(file);
    const ext = processedFile.name.split(".").pop() || "jpg";
    const uniqueName = formatInspecaoPhotoName(osNumber, index, ext);
    const namedFile = new File([processedFile], uniqueName, { type: processedFile.type });
    const filePath = `${orderId}/${uniqueName}`;

    const { data, error } = await supabase.storage
      .from("comprovantes-entrega")
      .upload(filePath, namedFile, {
        cacheControl: "3600",
        upsert: true,
      });

    if (error) {
      addSharePointLog("error", `Falha ao salvar foto temporária de inspeção: ${error.message}`);
      return { success: false, error: error.message };
    }

    addSharePointLog("info", `Foto da inspeção #${uniqueName} armazenada para sincronização com SharePoint.`);
    return {
      success: true,
      filePath: data.path,
      fileName: uniqueName,
      finalFile: namedFile,
    };
  } catch (err: any) {
    const msg = err?.message || "Falha ao processar foto da inspeção.";
    addSharePointLog("error", msg);
    return { success: false, error: msg };
  }
}

/**
 * Realiza o upload da foto/comprovante do protocolo de entrega diretamente para a pasta
 * 'PROTOCOLOS ENTREGAS' no SharePoint corporativo.
 */
export async function uploadDeliveryProtocolToSharePoint(
  file: File,
  osTitulo: string,
  recebedor?: string,
  onProgress?: (percent: number) => void,
  interactiveFallback = true
): Promise<{ success: boolean; driveItem?: DriveItemResponse; folderInfo?: SharePointFolderInfo; error?: string }> {
  try {
    const folderInfo = await getOrCreateProtocolosFolder(interactiveFallback);

    const cleanOs = osTitulo.replace(/^OS[\s._-]*/i, "").trim() || "SEM_OS";
    const timestamp = Date.now();
    const cleanRecebedor = recebedor ? `_${recebedor.replace(/[^a-zA-Z0-9]/g, "_")}` : "";
    const rawExt = file.name.substring(file.name.lastIndexOf(".")).toLowerCase();
    const ext = rawExt && rawExt.length <= 5 ? rawExt : ".jpg";
    const targetFileName = `OS_${cleanOs}_Protocolo_${timestamp}${cleanRecebedor}${ext}`;

    const protocolFile = new File([file], targetFileName, { type: file.type || "image/jpeg" });
    const driveItem = await uploadFileToSharePoint(protocolFile, folderInfo, onProgress, undefined, interactiveFallback);

    addSharePointLog("success", `Protocolo da O.S. #${cleanOs} salvo com sucesso no SharePoint!`, {
      fileName: targetFileName,
      size: file.size,
    });
    return { success: true, driveItem, folderInfo };
  } catch (err: any) {
    addSharePointLog("error", `Falha no upload de protocolo para o SharePoint: ${err?.message || err}`);
    return { success: false, error: err.message || "Falha no envio para o SharePoint." };
  }
}

/**
 * Sincroniza os comprovantes de entrega de uma ordem específica diretamente para a pasta
 * 'PROTOCOLOS ENTREGAS' no SharePoint corporativo.
 */
export async function syncOrderProtocolsToSharePoint(
  order: { id: string; titulo?: string; entregue_para?: string },
  interactiveFallback = true
): Promise<{ success: boolean; syncedCount: number; error?: string }> {
  try {
    addSharePointLog("info", `Iniciando envio dos comprovantes da O.S. #${order.titulo || order.id} para o SharePoint...`);

    const folderInfo = await getOrCreateProtocolosFolder(interactiveFallback);

    const { data: files, error: listErr } = await supabase.storage
      .from("comprovantes-entrega")
      .list(order.id, { limit: 10, sortBy: { column: "created_at", order: "desc" } });

    if (listErr) {
      addSharePointLog("error", `Erro ao acessar bucket comprovantes-entrega: ${listErr.message}`);
      return { success: false, syncedCount: 0, error: listErr.message };
    }

    const validFiles = (files || []).filter(
      (f) => f.name && !f.name.startsWith(".") && f.name !== ".emptyFolderPlaceholder"
    );

    if (validFiles.length === 0) {
      await supabase
        .from("orders")
        .update({ status_comprovante_sync: "sincronizado" } as any)
        .eq("id", order.id);
      return { success: true, syncedCount: 0 };
    }

    let syncedCount = 0;
    const cleanOs = (order.titulo || order.id).replace(/^OS[\s._-]*/i, "").trim() || "SEM_OS";

    for (const item of validFiles) {
      const filePath = `${order.id}/${item.name}`;
      const { data: blob, error: downloadErr } = await supabase.storage
        .from("comprovantes-entrega")
        .download(filePath);

      if (downloadErr || !blob) {
        addSharePointLog("warn", `Erro ao baixar foto temporária ${filePath}:`, downloadErr);
        continue;
      }

      const rawExt = item.name.substring(item.name.lastIndexOf(".")).toLowerCase();
      const ext = rawExt && rawExt.length <= 5 ? rawExt : ".jpg";
      const cleanRecebedor = order.entregue_para
        ? `_${order.entregue_para.replace(/[^a-zA-Z0-9]/g, "_")}`
        : "";
      const targetFileName = `OS_${cleanOs}_Protocolo_${Date.now()}${cleanRecebedor}${ext}`;

      const fileToUpload = new File([blob], targetFileName, { type: blob.type || "image/jpeg" });

      const driveItem = await uploadFileToSharePoint(
        fileToUpload,
        folderInfo,
        undefined,
        undefined,
        interactiveFallback
      );

      if (driveItem) {
        await supabase.from("order_attachments" as any).insert({
          order_id: order.id,
          nome_arquivo: driveItem.name || targetFileName,
          tamanho_bytes: driveItem.size || blob.size,
          content_type: blob.type || "image/jpeg",
          sharepoint_item_id: driveItem.id,
          sharepoint_folder_id: folderInfo.folderId,
          sharepoint_folder_name: folderInfo.folderName,
          sharepoint_drive_id: folderInfo.driveId,
          sharepoint_site_id: folderInfo.siteId,
          sharepoint_web_url: driveItem.webUrl,
          sharepoint_path: `${SHAREPOINT_PROTOCOLOS_FOLDER}/${driveItem.name}`,
          status: "sincronizado",
        });

        await supabase.storage.from("comprovantes-entrega").remove([filePath]);
        syncedCount++;
        addSharePointLog("success", `Foto salva na pasta PROTOCOLOS ENTREGAS com sucesso: ${driveItem.name}`);
      }
    }

    if (syncedCount > 0) {
      await supabase
        .from("orders")
        .update({ status_comprovante_sync: "sincronizado" } as any)
        .eq("id", order.id);
    }

    return { success: true, syncedCount };
  } catch (err: any) {
    addSharePointLog("error", `Falha ao sincronizar O.S. #${order.titulo || order.id}: ${err?.message || err}`);
    return { success: false, syncedCount: 0, error: err?.message || "Falha ao enviar ao SharePoint." };
  }
}

/**
 * Sincroniza fotos de comprovantes de entrega armazenadas temporariamente
 * para a pasta corporativa 'PROTOCOLOS ENTREGAS' no SharePoint.
 * Remove os arquivos temporários do Supabase Storage após o upload bem-sucedido.
 */
export async function syncPendingProtocolsToSharePoint(
  interactiveFallback = false
): Promise<{
  total: number;
  synced: number;
  failed: number;
  errors: string[];
}> {
  const result = { total: 0, synced: 0, failed: 0, errors: [] as string[] };

  try {
    // 1. Busca ordens ENTREGUES com comprovante pendente de envio para o SharePoint
    const { data: pendingOrders, error: ordersErr } = await supabase
      .from("orders")
      .select("id, titulo, entregue_para, status_comprovante_sync, status_entrega")
      .eq("status_entrega", "entregue")
      .in("status_comprovante_sync", ["pendente_sharepoint", "pendente"])
      .limit(50);

    if (ordersErr) {
      addSharePointLog("error", `Erro ao consultar ordens pendentes no Supabase: ${ordersErr.message}`);
      result.errors.push(`Erro no banco: ${ordersErr.message}`);
      return result;
    }

    if (!pendingOrders || pendingOrders.length === 0) {
      return result;
    }

    result.total = pendingOrders.length;
    addSharePointLog("info", `Iniciando sincronização de ${pendingOrders.length} protocolo(s) de entrega pendente(s)...`);

    // 2. Garante acesso à pasta PROTOCOLOS ENTREGAS no SharePoint
    let folderInfo: SharePointFolderInfo;
    try {
      folderInfo = await getOrCreateProtocolosFolder(interactiveFallback);
    } catch (folderErr: any) {
      const errMsg = folderErr?.message || "Falha ao acessar pasta PROTOCOLOS ENTREGAS no SharePoint.";
      addSharePointLog("error", `Não foi possível acessar a pasta PROTOCOLOS ENTREGAS: ${errMsg}`);
      result.errors.push(errMsg);
      result.failed = pendingOrders.length;
      return result;
    }

    for (const order of pendingOrders) {
      try {
        // Lista arquivos temporários no bucket 'comprovantes-entrega' para esta ordem
        const { data: files, error: listErr } = await supabase.storage
          .from("comprovantes-entrega")
          .list(order.id, { limit: 10, sortBy: { column: "created_at", order: "desc" } });

        const validFiles = (files || []).filter((f) => f.name && !f.name.startsWith("."));

        if (listErr) {
          addSharePointLog("error", `Erro ao listar fotos temporárias da O.S. #${order.titulo}: ${listErr.message}`);
          result.failed++;
          result.errors.push(`O.S. ${order.titulo}: ${listErr.message}`);
          continue;
        }

        if (validFiles.length === 0) {
          // Se a listagem teve sucesso e de fato não há arquivos no bucket, libera a ordem da fila
          await supabase
            .from("orders")
            .update({ status_comprovante_sync: "sincronizado" } as any)
            .eq("id", order.id);

          result.synced++;
          addSharePointLog("info", `O.S. #${order.titulo || order.id}: fila liberada (sem fotos pendentes no bucket).`);
          continue;
        }

        for (const item of validFiles) {
          const filePath = `${order.id}/${item.name}`;
          const { data: blob, error: downloadErr } = await supabase.storage
            .from("comprovantes-entrega")
            .download(filePath);

          if (downloadErr || !blob) {
            addSharePointLog("warn", `Falha ao baixar foto temporária da O.S. #${order.titulo} (${filePath})`, downloadErr);
            continue;
          }

          const cleanOs = (order.titulo || order.id).replace(/^OS[\s._-]*/i, "").trim() || "SEM_OS";
          const rawExt = item.name.substring(item.name.lastIndexOf(".")).toLowerCase();
          const ext = rawExt && rawExt.length <= 5 ? rawExt : ".jpg";
          const cleanRecebedor = order.entregue_para
            ? `_${order.entregue_para.replace(/[^a-zA-Z0-9]/g, "_")}`
            : "";
          const targetFileName = `OS_${cleanOs}_Protocolo_${Date.now()}${cleanRecebedor}${ext}`;

          const fileToUpload = new File([blob], targetFileName, { type: blob.type || "image/jpeg" });

          // Upload do arquivo para a pasta PROTOCOLOS ENTREGAS no SharePoint
          const driveItem = await uploadFileToSharePoint(
            fileToUpload,
            folderInfo,
            undefined,
            undefined,
            interactiveFallback
          );

          if (driveItem) {
            // Registra os metadados do arquivo em order_attachments
            await supabase.from("order_attachments" as any).insert({
              order_id: order.id,
              nome_arquivo: driveItem.name || targetFileName,
              tamanho_bytes: driveItem.size || blob.size,
              content_type: blob.type || "image/jpeg",
              sharepoint_item_id: driveItem.id,
              sharepoint_folder_id: folderInfo.folderId,
              sharepoint_folder_name: folderInfo.folderName,
              sharepoint_drive_id: folderInfo.driveId,
              sharepoint_site_id: folderInfo.siteId,
              sharepoint_web_url: driveItem.webUrl,
              sharepoint_path: `${SHAREPOINT_PROTOCOLOS_FOLDER}/${driveItem.name}`,
              status: "sincronizado",
            });

            // Remove o arquivo temporário do bucket para manter o storage limpo
            await supabase.storage.from("comprovantes-entrega").remove([filePath]);
            addSharePointLog("success", `Foto da O.S. #${order.titulo} sincronizada no SharePoint: ${driveItem.name}`);
          }
        }

        // Atualiza a ordem como sincronizada
        await supabase
          .from("orders")
          .update({ status_comprovante_sync: "sincronizado" } as any)
          .eq("id", order.id);

        result.synced++;
      } catch (orderErr: any) {
        addSharePointLog("error", `Erro ao sincronizar O.S. #${order.titulo || order.id}: ${orderErr?.message || orderErr}`);
        result.failed++;
        result.errors.push(`O.S. ${order.titulo || order.id}: ${orderErr?.message || orderErr}`);
      }
    }
  } catch (err: any) {
    addSharePointLog("error", `Erro geral na rotina de sincronização: ${err?.message || err}`);
    result.errors.push(err?.message || "Falha geral de sincronização.");
  }

  return result;
}

/**
 * Sincroniza fotos de inspeção pendentes armazenadas no bucket temporário
 * diretamente para a pasta corporativa 'INSPEÇÃO/<numero-da-OS>' no SharePoint.
 * Remove os arquivos temporários do Supabase Storage após o upload bem-sucedido.
 */
export async function syncPendingInspecaoPhotosToSharePoint(
  interactiveFallback = false
): Promise<{
  total: number;
  synced: number;
  failed: number;
  errors: string[];
}> {
  const result = { total: 0, synced: 0, failed: 0, errors: [] as string[] };

  try {
    // 1. Busca ordens que contenham inspecao_fotos no banco
    const { data: ordersWithPhotos, error: queryErr } = await supabase
      .from("orders")
      .select("id, titulo, inspecao_fotos")
      .not("inspecao_fotos", "is", null)
      .limit(50);

    if (queryErr || !ordersWithPhotos) {
      if (queryErr) result.errors.push(queryErr.message);
      return result;
    }

    // Filtra ordens que têm fotos com status "pendente_sharepoint" ou sem sharepoint_item_id
    const pendingOrders = ordersWithPhotos.filter((ord: any) => {
      const fotos: InspecaoFoto[] = Array.isArray(ord.inspecao_fotos) ? ord.inspecao_fotos : [];
      return fotos.some(
        (f) => f.status === "pendente_sharepoint" || (!f.web_url && !f.sharepoint_item_id)
      );
    });

    if (pendingOrders.length === 0) {
      return result;
    }

    // 2. Garante o token do SharePoint
    let token: string | null = null;
    try {
      token = await getSharePointAccessToken(interactiveFallback);
    } catch {
      return result; // Sem sessão ativa nesta máquina; aguarda próxima oportunidade
    }

    if (!token) return result;

    for (const ord of pendingOrders) {
      const cleanOs = (ord.titulo || ord.id).replace(/^OS[\s._-]*/i, "").trim() || "SEM_OS";
      const currentFotos: InspecaoFoto[] = Array.isArray(ord.inspecao_fotos) ? [...ord.inspecao_fotos] : [];
      let orderUpdated = false;

      let osFolder: SharePointFolderInfo;
      try {
        osFolder = await getOrCreateInspecaoOsFolder(cleanOs, interactiveFallback);
      } catch (folderErr: any) {
        result.errors.push(`O.S. #${cleanOs}: ${folderErr?.message || folderErr}`);
        continue;
      }

      for (let i = 0; i < currentFotos.length; i++) {
        const foto = currentFotos[i];
        if (foto.status !== "pendente_sharepoint" && foto.web_url && foto.sharepoint_item_id) {
          continue; // Já sincronizado
        }

        result.total++;
        const storagePath = foto.storage_path || `${ord.id}/${foto.nome_arquivo}`;

        try {
          const { data: blob, error: downloadErr } = await supabase.storage
            .from("comprovantes-entrega")
            .download(storagePath);

          if (downloadErr || !blob) {
            continue;
          }

          const fileToUpload = new File([blob], foto.nome_arquivo, {
            type: blob.type || "image/jpeg",
          });

          const driveItem = await uploadFileToSharePoint(
            fileToUpload,
            osFolder,
            undefined,
            undefined,
            interactiveFallback
          );

          if (driveItem) {
            currentFotos[i] = {
              ...foto,
              web_url: driveItem.webUrl,
              sharepoint_item_id: driveItem.id,
              sharepoint_folder_id: osFolder.folderId,
              status: "sincronizado",
              storage_path: undefined,
            };
            orderUpdated = true;
            result.synced++;

            // Grava metadados em order_attachments
            await supabase.from("order_attachments" as any).insert({
              order_id: ord.id,
              nome_arquivo: driveItem.name || foto.nome_arquivo,
              tamanho_bytes: driveItem.size || blob.size,
              content_type: blob.type || "image/jpeg",
              sharepoint_item_id: driveItem.id,
              sharepoint_folder_id: osFolder.folderId,
              sharepoint_folder_name: osFolder.folderName,
              sharepoint_drive_id: osFolder.driveId,
              sharepoint_site_id: osFolder.siteId,
              sharepoint_web_url: driveItem.webUrl,
              sharepoint_path: `INSPEÇÃO/${cleanOs}/${driveItem.name}`,
              status: "sincronizado",
            }).catch((err) => console.warn("[SyncInspecao] order_attachments warning:", err));

            // Remove o arquivo temporário do bucket para manter o storage limpo
            await supabase.storage.from("comprovantes-entrega").remove([storagePath]);
            addSharePointLog(
              "success",
              `Foto da Inspeção da O.S. #${cleanOs} sincronizada no SharePoint: ${driveItem.name}`
            );
          }
        } catch (itemErr: any) {
          result.failed++;
          result.errors.push(`Foto ${foto.nome_arquivo}: ${itemErr?.message || itemErr}`);
        }
      }

      if (orderUpdated) {
        await supabase
          .from("orders")
          .update({ inspecao_fotos: currentFotos } as any)
          .eq("id", ord.id);
      }
    }
  } catch (err: any) {
    result.errors.push(err?.message || "Erro geral na sincronização de fotos da inspeção.");
  }

  return result;
}

/**
 * Executa uma bateria completa de testes de diagnóstico no SharePoint e Microsoft Graph.
 */
export async function testSharePointConnection(interactiveFallback = true): Promise<{
  success: boolean;
  siteId?: string;
  driveId?: string;
  kabanFolderId?: string;
  protocolosFolderId?: string;
  userAccount?: string;
  latencyMs: number;
  error?: string;
}> {
  const start = performance.now();
  resetSharePointCache();
  try {
    addSharePointLog("info", "Iniciando teste de conectividade com Microsoft Graph / SharePoint...");
    const account = await getActiveMicrosoftAccount();
    const { siteId, driveId } = await resolveSharePointSiteAndDrive(interactiveFallback);
    const kabanFolderId = await ensureKabanRootFolder();
    const folderInfo = await getOrCreateProtocolosFolder(interactiveFallback);
    const latencyMs = Math.round(performance.now() - start);

    addSharePointLog("success", `Conexão SharePoint 100% operacional (${latencyMs}ms)!`, {
      siteId,
      driveId,
      kabanFolderId,
      protocolosFolderId: folderInfo.folderId,
      user: account?.username,
    });

    return {
      success: true,
      siteId,
      driveId,
      kabanFolderId,
      protocolosFolderId: folderInfo.folderId,
      userAccount: account?.username,
      latencyMs,
    };
  } catch (err: any) {
    const latencyMs = Math.round(performance.now() - start);
    addSharePointLog("error", `Teste de conexão falhou (${latencyMs}ms): ${err?.message || err}`, err);
    return {
      success: false,
      latencyMs,
      error: err?.message || "Falha ao conectar no SharePoint.",
    };
  }
}

/**
 * Localiza ou cria a pasta da O.S. (ex.: KABAN/OS-1045) sem duplicidades.
 */
export async function getOrCreateOsFolder(
  osIdentifier: string,
  osNumberDisplay?: string
): Promise<SharePointFolderInfo> {
  const { siteId, driveId } = await resolveSharePointSiteAndDrive();
  const kabanFolderId = await ensureKabanRootFolder();
  const token = await getSharePointAccessToken();

  const folderName = formatOsFolderName(osIdentifier, osNumberDisplay);

  // 1. Verifica se a pasta da O.S. já existe dentro de KABAN
  const checkUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/items/${kabanFolderId}:/${encodeURIComponent(
    folderName
  )}`;
  const checkRes = await fetch(checkUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });

  if (checkRes.ok) {
    const folderData: DriveItemResponse = await checkRes.json();
    return {
      folderId: folderData.id,
      folderName: folderData.name,
      folderWebUrl: folderData.webUrl,
      driveId,
      siteId,
    };
  }

  // 2. Se não existir, cria a pasta da O.S. dentro de KABAN
  const createUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/items/${kabanFolderId}/children`;
  const createRes = await fetch(createUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: folderName,
      folder: {},
      "@microsoft.graph.conflictBehavior": "fail",
    }),
  });

  if (createRes.ok) {
    const createdFolder: DriveItemResponse = await createRes.json();
    return {
      folderId: createdFolder.id,
      folderName: createdFolder.name,
      folderWebUrl: createdFolder.webUrl,
      driveId,
      siteId,
    };
  }

  // Se retornou 409 (pasta já existia por concorrência simultânea), busca a pasta existente
  if (createRes.status === 409) {
    const retryRes = await fetch(checkUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (retryRes.ok) {
      const folderData: DriveItemResponse = await retryRes.json();
      return {
        folderId: folderData.id,
        folderName: folderData.name,
        folderWebUrl: folderData.webUrl,
        driveId,
        siteId,
      };
    }
  }

  const errData = await createRes.json().catch(() => ({}));
  throw new Error(`Falha ao criar pasta ${folderName} no SharePoint: ${errData?.error?.message || createRes.statusText}`);
}

/**
 * Lista todos os arquivos existentes dentro da pasta da O.S. no SharePoint.
 * Utilizado para descoberta automática e sincronização resiliente de anexos (auto-reconciliação).
 */
export async function listFilesInOsFolder(
  osIdentifier: string,
  osNumberDisplay?: string,
  interactiveFallback = false
): Promise<{ folder: SharePointFolderInfo; files: DriveItemResponse[] } | null> {
  try {
    const { siteId, driveId } = await resolveSharePointSiteAndDrive(interactiveFallback);
    const kabanFolderId = await ensureKabanRootFolder();
    const token = await getSharePointAccessToken(interactiveFallback);

    const folderName = formatOsFolderName(osIdentifier, osNumberDisplay);

    // 1. Verifica se a pasta da O.S. existe dentro de KABAN
    const folderUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/items/${kabanFolderId}:/${encodeURIComponent(
      folderName
    )}`;
    const folderRes = await fetch(folderUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });

    if (!folderRes.ok) {
      // Pasta ainda não existe no SharePoint
      return null;
    }

    const folderData: DriveItemResponse = await folderRes.json();
    const folderInfo: SharePointFolderInfo = {
      folderId: folderData.id,
      folderName: folderData.name,
      folderWebUrl: folderData.webUrl,
      driveId,
      siteId,
    };

    // 2. Lista os arquivos filhos da pasta da O.S.
    const listChildrenUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/items/${folderData.id}/children?$top=200`;
    const listRes = await fetch(listChildrenUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });

    if (!listRes.ok) {
      return { folder: folderInfo, files: [] };
    }

    const listData = await listRes.json();
    const items: DriveItemResponse[] = listData.value || [];
    // Filtra apenas itens de arquivo (ignora subpastas)
    const files = items.filter((it) => !it.folder);

    return {
      folder: folderInfo,
      files,
    };
  } catch (err) {
    console.warn(`[sharepointService] Falha ao listar arquivos da pasta da O.S. (${osIdentifier}):`, err);
    return null;
  }
}

/**
 * Envia um arquivo diretamente do navegador para a pasta correspondente no SharePoint.
 * Arquivos < 4 MB: Upload direto via PUT no Microsoft Graph.
 * Arquivos >= 4 MB: Upload session em fatias (chunks de 5 MB) com progresso em tempo real.
 */
export async function uploadFileToSharePoint(
  file: File,
  folderInfo: SharePointFolderInfo,
  onProgress?: (percent: number) => void,
  abortSignal?: AbortSignal,
  interactiveFallback = true
): Promise<DriveItemResponse> {
  const { siteId, driveId, folderId } = folderInfo;
  const fileName = file.name;

  // Sanitiza nome do arquivo para o SharePoint (remove : * ? " < > | # %)
  const safeFileName = fileName.replace(/[:*?"<>|#%]/g, "_");

  const maxAttempts = 3;
  let lastError: any = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (abortSignal?.aborted) {
      throw new Error("Upload cancelado pelo usuário.");
    }

    try {
      const token = await getSharePointAccessToken(interactiveFallback);

      if (file.size < DIRECT_UPLOAD_LIMIT_BYTES) {
        return await uploadSmallFile(file, siteId, driveId, folderId, safeFileName, token, onProgress, abortSignal);
      }

      return await uploadLargeFileInChunks(file, siteId, driveId, folderId, safeFileName, token, onProgress, abortSignal);
    } catch (err: any) {
      lastError = err;
      const msg = String(err?.message || err || "");

      if (abortSignal?.aborted || msg.includes("cancelado pelo usuário")) {
        throw err;
      }

      addSharePointLog(
        "upload",
        "error",
        `Tentativa ${attempt}/${maxAttempts} falhou para "${fileName}" (${(file.size / 1024 / 1024).toFixed(2)} MB): ${msg}`
      );

      try {
        const prev = JSON.parse(localStorage.getItem("sp_error_logs") || "[]");
        const next = [
          {
            at: new Date().toISOString(),
            file: fileName,
            size: file.size,
            attempt,
            error: msg,
          },
          ...(Array.isArray(prev) ? prev : []),
        ].slice(0, 50);
        localStorage.setItem("sp_error_logs", JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }

      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, attempt - 1)));
      }
    }
  }

  throw lastError || new Error(`Falha ao enviar "${fileName}" para o SharePoint.`);
}

/**
 * Upload direto de arquivo pequeno (< 4 MB) com XHR para acompanhamento de progresso
 */
function uploadSmallFile(
  file: File,
  siteId: string,
  driveId: string,
  folderId: string,
  fileName: string,
  token: string,
  onProgress?: (percent: number) => void,
  abortSignal?: AbortSignal
): Promise<DriveItemResponse> {
  return new Promise((resolve, reject) => {
    const url = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/items/${folderId}:/${encodeURIComponent(
      fileName
    )}:/content`;

    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");

    if (abortSignal) {
      abortSignal.addEventListener("abort", () => {
        xhr.abort();
        reject(new Error("Upload cancelado pelo usuário."));
      });
    }

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const percent = Math.min(99, Math.round((e.loaded / e.total) * 100));
          onProgress(percent);
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data: DriveItemResponse = JSON.parse(xhr.responseText);
          if (onProgress) onProgress(100);
          resolve(data);
        } catch {
          reject(new Error("Erro ao interpretar resposta do SharePoint."));
        }
      } else {
        let errMsg = `Falha no upload (${xhr.status}): ${xhr.statusText}`;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.error?.message) errMsg = parsed.error.message;
        } catch {}
        reject(new Error(errMsg));
      }
    };

    xhr.onerror = () => {
      reject(new Error("Erro de rede ao enviar arquivo ao SharePoint. Verifique sua conexão."));
    };

    xhr.send(file);
  });
}

/**
 * Upload de arquivos grandes via Microsoft Graph createUploadSession
 */
async function uploadLargeFileInChunks(
  file: File,
  siteId: string,
  driveId: string,
  folderId: string,
  fileName: string,
  token: string,
  onProgress?: (percent: number) => void,
  abortSignal?: AbortSignal
): Promise<DriveItemResponse> {
  // 1. Criar Upload Session no Microsoft Graph
  const sessionUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/items/${folderId}:/${encodeURIComponent(
    fileName
  )}:/createUploadSession`;

  const sessionRes = await fetch(sessionUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      item: {
        "@microsoft.graph.conflictBehavior": "rename",
        name: fileName,
      },
    }),
  });

  if (!sessionRes.ok) {
    const err = await sessionRes.json().catch(() => ({}));
    throw new Error(`Falha ao iniciar sessão de upload no SharePoint: ${err?.error?.message || sessionRes.statusText}`);
  }

  const sessionData = await sessionRes.json();
  const uploadUrl: string = sessionData.uploadUrl;
  const totalSize = file.size;

  let byteStart = 0;
  let finalDriveItem: DriveItemResponse | null = null;

  // 2. Loop de envio de cada chunk
  while (byteStart < totalSize) {
    if (abortSignal?.aborted) {
      // Cancela a sessão no SharePoint
      fetch(uploadUrl, { method: "DELETE" }).catch(() => {});
      throw new Error("Upload cancelado pelo usuário.");
    }

    const byteEnd = Math.min(byteStart + CHUNK_SIZE_BYTES, totalSize);
    const chunkBlob = file.slice(byteStart, byteEnd);
    const chunkSize = byteEnd - byteStart;

    // Retry com até 3 tentativas por chunk em caso de oscilação de rede
    let attempts = 0;
    let chunkSuccess = false;

    while (attempts < 3 && !chunkSuccess) {
      attempts++;
      try {
        const chunkRes = await uploadSingleChunk(
          uploadUrl,
          chunkBlob,
          byteStart,
          byteEnd - 1,
          totalSize,
          (chunkLoaded) => {
            if (onProgress) {
              const currentOverallBytes = byteStart + chunkLoaded;
              const percent = Math.min(99, Math.round((currentOverallBytes / totalSize) * 100));
              onProgress(percent);
            }
          },
          abortSignal
        );

        if (chunkRes.status === 200 || chunkRes.status === 201) {
          // Último chunk completado com sucesso!
          finalDriveItem = chunkRes.data;
          chunkSuccess = true;
        } else if (chunkRes.status === 202) {
          // Chunk intermediário recebido com sucesso pelo SharePoint
          chunkSuccess = true;
        } else {
          throw new Error(`SharePoint retornou status inesperado ${chunkRes.status}`);
        }
      } catch (chunkErr) {
        if (abortSignal?.aborted) throw chunkErr;
        if (attempts >= 3) {
          throw new Error(`Falha ao transmitir bloco do arquivo (${byteStart}-${byteEnd}) após 3 tentativas: ${chunkErr}`);
        }
        // Espera 1s antes da nova tentativa
        await new Promise((r) => setTimeout(r, 1000));
      }
    }

    byteStart = byteEnd;
  }

  if (onProgress) onProgress(100);
  if (!finalDriveItem) {
    throw new Error("O upload foi concluído, mas o SharePoint não retornou os metadados do arquivo.");
  }

  return finalDriveItem;
}

/**
 * Envia um chunk individual via XMLHttpRequest para medição precisa de bytes transmitidos
 */
function uploadSingleChunk(
  uploadUrl: string,
  chunk: Blob,
  rangeStart: number,
  rangeEnd: number,
  totalSize: number,
  onChunkProgress?: (bytesLoaded: number) => void,
  abortSignal?: AbortSignal
): Promise<{ status: number; data?: DriveItemResponse }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl);
    xhr.setRequestHeader("Content-Length", chunk.size.toString());
    xhr.setRequestHeader("Content-Range", `bytes ${rangeStart}-${rangeEnd}/${totalSize}`);

    if (abortSignal) {
      abortSignal.addEventListener("abort", () => {
        xhr.abort();
        reject(new Error("Upload cancelado"));
      });
    }

    if (xhr.upload && onChunkProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          onChunkProgress(e.loaded);
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status === 200 || xhr.status === 201) {
        try {
          const data = JSON.parse(xhr.responseText);
          resolve({ status: xhr.status, data });
        } catch {
          resolve({ status: xhr.status });
        }
      } else if (xhr.status === 202) {
        resolve({ status: xhr.status });
      } else {
        reject(new Error(`Erro ao enviar bloco do arquivo (${xhr.status}): ${xhr.statusText}`));
      }
    };

    xhr.onerror = () => {
      reject(new Error("Erro de conexão durante o envio do bloco ao SharePoint."));
    };

    xhr.send(chunk);
  });
}

/**
 * Exclui um arquivo definitivamente do SharePoint pelo ID do item
 */
export async function deleteFileFromSharePoint(itemId: string): Promise<void> {
  const token = await getSharePointAccessToken();
  const { siteId, driveId } = await resolveSharePointSiteAndDrive();

  const url = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/items/${itemId}`;
  const res = await fetch(url, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  // 204 No Content indica sucesso. 404 também consideramos resolvido pois o arquivo já não existe.
  if (!res.ok && res.status !== 204 && res.status !== 404) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`Falha ao excluir arquivo do SharePoint: ${err?.error?.message || res.statusText}`);
  }
}

/**
 * Obtém os bytes binários (Blob) de um arquivo do SharePoint via downloadUrl ou stream do Graph
 */
export async function fetchSharePointFileBlob(
  itemId: string,
  driveId?: string
): Promise<Blob> {
  const token = await getSharePointAccessToken();
  const resolved = await resolveSharePointSiteAndDrive();
  const effectiveDriveId = driveId || resolved.driveId;

  // 1. Tenta obter a URL de download direto (CDN pré-autenticada da Microsoft)
  const metaUrl = `https://graph.microsoft.com/v1.0/sites/${resolved.siteId}/drives/${effectiveDriveId}/items/${itemId}?select=id,name,@microsoft.graph.downloadUrl`;
  try {
    const metaRes = await fetch(metaUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (metaRes.ok) {
      const data = await metaRes.json();
      const downloadUrl = data["@microsoft.graph.downloadUrl"];
      if (downloadUrl) {
        const fileRes = await fetch(downloadUrl);
        if (fileRes.ok) {
          return await fileRes.blob();
        }
      }
    }
  } catch (metaErr) {
    console.warn("[SharePoint] Falha ao obter @microsoft.graph.downloadUrl, tentando stream binário:", metaErr);
  }

  // 2. Fallback: Baixa os bytes via Graph API
  const contentUrl = `https://graph.microsoft.com/v1.0/sites/${resolved.siteId}/drives/${effectiveDriveId}/items/${itemId}/content`;
  const contentRes = await fetch(contentUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!contentRes.ok) {
    throw new Error(`Falha ao obter arquivo do SharePoint (${contentRes.status})`);
  }

  return await contentRes.blob();
}

/**
 * Baixa um arquivo do SharePoint diretamente pelo Microsoft Graph
 */
export async function downloadFileFromSharePoint(
  itemId: string,
  fileName: string,
  driveId?: string
): Promise<void> {
  const token = await getSharePointAccessToken();
  const resolved = await resolveSharePointSiteAndDrive();
  const effectiveDriveId = driveId || resolved.driveId;

  // 1. Tenta obter a URL de download direto (CDN pré-autenticada da Microsoft)
  const metaUrl = `https://graph.microsoft.com/v1.0/sites/${resolved.siteId}/drives/${effectiveDriveId}/items/${itemId}?select=id,name,@microsoft.graph.downloadUrl`;
  try {
    const metaRes = await fetch(metaUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (metaRes.ok) {
      const data = await metaRes.json();
      const downloadUrl = data["@microsoft.graph.downloadUrl"];
      if (downloadUrl) {
        const a = document.createElement("a");
        a.href = downloadUrl;
        a.download = fileName;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }
    }
  } catch (metaErr) {
    console.warn("[SharePoint] Falha ao obter @microsoft.graph.downloadUrl, tentando stream binário:", metaErr);
  }

  // 2. Fallback: Baixa os bytes via Graph API e cria um Object URL local
  const blob = await fetchSharePointFileBlob(itemId, driveId);
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
}

export interface FolderZipProgress {
  currentFile: number;
  totalFiles: number;
  fileName: string;
  status: "downloading" | "zipping" | "done";
  percent: number;
}

/**
 * Baixa todos os arquivos da pasta da O.S. e empacota em um arquivo .zip
 */
export async function downloadFolderAsZipFromSharePoint(
  attachments: Array<{ id?: string; sharepoint_item_id: string; nome_arquivo: string; sharepoint_drive_id?: string }>,
  zipBaseName: string,
  onProgress?: (progress: FolderZipProgress) => void
): Promise<void> {
  if (!attachments || attachments.length === 0) {
    throw new Error("Nenhum anexo encontrado para baixar.");
  }

  const zip = new JSZip();
  const total = attachments.length;
  const usedNames = new Set<string>();

  for (let i = 0; i < total; i++) {
    const att = attachments[i];
    onProgress?.({
      currentFile: i + 1,
      totalFiles: total,
      fileName: att.nome_arquivo,
      status: "downloading",
      percent: Math.round((i / total) * 90),
    });

    const fileBlob = await fetchSharePointFileBlob(
      att.sharepoint_item_id,
      att.sharepoint_drive_id
    );

    // Evita colisão de nomes idênticos no mesmo ZIP
    let finalFileName = att.nome_arquivo;
    if (usedNames.has(finalFileName)) {
      const extIndex = finalFileName.lastIndexOf(".");
      const nameWithoutExt = extIndex !== -1 ? finalFileName.slice(0, extIndex) : finalFileName;
      const ext = extIndex !== -1 ? finalFileName.slice(extIndex) : "";
      let count = 2;
      while (usedNames.has(`${nameWithoutExt} (${count})${ext}`)) {
        count++;
      }
      finalFileName = `${nameWithoutExt} (${count})${ext}`;
    }
    usedNames.add(finalFileName);

    zip.file(finalFileName, fileBlob);
  }

  onProgress?.({
    currentFile: total,
    totalFiles: total,
    fileName: "",
    status: "zipping",
    percent: 95,
  });

  const zipBlob = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  const safeZipName = zipBaseName.endsWith(".zip") ? zipBaseName : `${zipBaseName}.zip`;
  const blobUrl = URL.createObjectURL(zipBlob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = safeZipName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);

  onProgress?.({
    currentFile: total,
    totalFiles: total,
    fileName: safeZipName,
    status: "done",
    percent: 100,
  });
}


const SHAREPOINT_QUALIDADE_FOLDER = "QUALIDADE";
const SHAREPOINT_QUALIDADE_URL =
  "https://primacorgraficaeditora.sharepoint.com/sites/Produo_grupo/Documentos%20Compartilhados/QUALIDADE";

let cachedQualidadeFolderId: string | null = null;

/**
 * Garante que a pasta 'QUALIDADE' existe na raiz da biblioteca Documentos Compartilhados.
 */
export async function getOrCreateQualidadeFolder(interactiveFallback = true): Promise<SharePointFolderInfo> {
  const { siteId, driveId } = await resolveSharePointSiteAndDrive(interactiveFallback);

  if (cachedQualidadeFolderId) {
    return {
      folderId: cachedQualidadeFolderId,
      folderName: SHAREPOINT_QUALIDADE_FOLDER,
      folderWebUrl: SHAREPOINT_QUALIDADE_URL,
      siteId,
      driveId,
    };
  }

  const token = await getSharePointAccessToken(interactiveFallback);
  const listChildrenUrl = `https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/root/children?$top=100`;
  const listRes = await fetch(listChildrenUrl, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });

  if (listRes.ok) {
    const listData = await listRes.json();
    const items: Array<{ id: string; name: string; webUrl?: string; folder?: any }> = listData.value || [];
    const existing = items.find((i) => i.folder && i.name.trim().toUpperCase() === SHAREPOINT_QUALIDADE_FOLDER);
    if (existing) {
      cachedQualidadeFolderId = existing.id;
      return {
        folderId: existing.id,
        folderName: existing.name,
        folderWebUrl: existing.webUrl || SHAREPOINT_QUALIDADE_URL,
        siteId,
        driveId,
      };
    }
  }

  const createRes = await fetch(`https://graph.microsoft.com/v1.0/sites/${siteId}/drives/${driveId}/root/children`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: SHAREPOINT_QUALIDADE_FOLDER,
      folder: {},
      "@microsoft.graph.conflictBehavior": "rename",
    }),
  });

  if (!createRes.ok) {
    throw new Error(`Erro ao criar/acessar pasta QUALIDADE no SharePoint (${createRes.status})`);
  }

  const created = await createRes.json();
  cachedQualidadeFolderId = created.id;
  return {
    folderId: created.id,
    folderName: created.name || SHAREPOINT_QUALIDADE_FOLDER,
    folderWebUrl: created.webUrl || SHAREPOINT_QUALIDADE_URL,
    siteId,
    driveId,
  };
}

/**
 * Envia uma evidência (foto ou vídeo) de RNC para a pasta QUALIDADE no SharePoint.
 */
export async function uploadQualidadeEvidenceToSharePoint(
  file: File,
  rncNumero: string,
  interactiveFallback = true
): Promise<{ id: string; name: string; url: string; path: string }> {
  const folderInfo = await getOrCreateQualidadeFolder(interactiveFallback);
  const safeNumero = rncNumero.replace(/[^\w.-]/g, "-");
  const stampedName = `${safeNumero}_${Date.now()}_${file.name}`;
  const renamedFile = new File([file], stampedName, { type: file.type });

  const driveItem = await uploadFileToSharePoint(
    renamedFile,
    folderInfo,
    undefined,
    undefined,
    interactiveFallback
  );

  return {
    id: driveItem.id,
    name: file.name,
    url: driveItem.webUrl || driveItem["@microsoft.graph.downloadUrl"] || SHAREPOINT_QUALIDADE_URL,
    path: `${SHAREPOINT_QUALIDADE_FOLDER}/${stampedName}`,
  };
}
