import type { DriveFileRecord } from '../types/loom';

const WORKSPACE_FOLDER_NAME = 'Loom Agent Workspace';

export async function findOrCreateDriveWorkspaceFolder(
  accessToken: string
): Promise<{ id: string; name: string }> {
  const q = encodeURIComponent(
    `name = '${WORKSPACE_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=5`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!searchRes.ok) {
    throw new Error(`Google Drive lookup failed (${searchRes.status}). Sign in again to refresh Drive access.`);
  }
  const searchData = (await searchRes.json()) as { files?: Array<{ id: string; name: string }> };
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0];
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: WORKSPACE_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Could not create Drive folder (${createRes.status}).`);
  }
  return (await createRes.json()) as { id: string; name: string };
}

export async function listDriveWorkspaceFiles(
  accessToken: string,
  folderId?: string
): Promise<DriveFileRecord[]> {
  const clauses = ['trashed = false', "mimeType != 'application/vnd.google-apps.folder'"];
  if (folderId) {
    clauses.push(`'${folderId.replace(/'/g, '')}' in parents`);
  }
  const params = new URLSearchParams({
    q: clauses.join(' and '),
    orderBy: 'modifiedTime desc',
    pageSize: '40',
    fields: 'files(id,name,mimeType,modifiedTime,size)',
  });

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Google Drive file listing failed (${res.status}).`);
  }
  const data = (await res.json()) as { files?: DriveFileRecord[] };
  return data.files ?? [];
}

export async function readDriveFileContent(accessToken: string, fileId: string): Promise<string> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Failed to read Google Drive file (${res.status}).`);
  }
  return res.text();
}

/**
 * IMPORTANT: Only invoke after explicit user confirmation in ConfirmActionModal.
 */
export async function writeDriveWorkspaceFile(params: {
  accessToken: string;
  folderId?: string;
  fileName: string;
  content: string;
  mimeType: string;
  existingFileId?: string;
}): Promise<DriveFileRecord> {
  const { accessToken, folderId, fileName, content, mimeType, existingFileId } = params;
  const boundary = `loom_boundary_${Date.now()}`;
  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType,
  };
  if (!existingFileId && folderId) {
    metadata.parents = [folderId];
  }

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    `Content-Type: ${mimeType}; charset=UTF-8`,
    '',
    content,
    `--${boundary}--`,
  ].join('\r\n');

  const url = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size';

  const res = await fetch(url, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Drive write failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  return (await res.json()) as DriveFileRecord;
}

/**
 * IMPORTANT: Only invoke after explicit user confirmation in ConfirmActionModal.
 */
export async function deleteDriveWorkspaceFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Drive delete failed (${res.status}).`);
  }
}
