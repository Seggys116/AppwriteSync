import { Request, Response } from 'express';
import { Profile } from '../config/config.js';

export interface ForwardedResponse {
  status: number;
  headers: Record<string, string>;
  body: any;
}

export async function forwardRequest(
  targetProfile: Profile,
  req: Request
): Promise<ForwardedResponse> {
  const targetUrl = `${targetProfile.endpoint}${req.path}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Appwrite-Project': targetProfile.projectId,
    'X-Appwrite-Key': targetProfile.apiKey,
  };

  // Preserve other relevant headers
  if (req.headers['x-appwrite-response-format']) {
    headers['x-appwrite-response-format'] = req.headers['x-appwrite-response-format'] as string;
  }

  const options: RequestInit = {
    method: req.method,
    headers,
  };

  // Add body for non-GET requests
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.body) {
    options.body = JSON.stringify(req.body);
  }

  // Build query string
  const queryString = new URLSearchParams(req.query as Record<string, string>).toString();
  const finalUrl = queryString ? `${targetUrl}?${queryString}` : targetUrl;

  try {
    const response = await fetch(finalUrl, options);
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    let body: any;
    const contentType = response.headers.get('content-type');
    if (contentType && contentType.includes('application/json')) {
      body = await response.json();
    } else {
      body = await response.text();
    }

    return {
      status: response.status,
      headers: responseHeaders,
      body,
    };
  } catch (error) {
    throw new Error(`Failed to forward request to ${targetUrl}: ${(error as Error).message}`);
  }
}
