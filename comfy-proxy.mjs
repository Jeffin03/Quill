#!/usr/bin/env node
/**
 * Quill — local ComfyUI + NVIDIA NIM browser bridge.
 *
 * ComfyUI rejects cross-origin requests from the PWA (403 on Host/Origin port
 * mismatch, and cross-site requests are blocked entirely), and NVIDIA's hosted
 * NIM API returns no CORS headers at all. This small proxy forwards requests
 * server-side with CORS headers so Quill can talk to either provider from any
 * origin.
 *
 *   /...       -> ComfyUI (COMFY_URL, default http://127.0.0.1:8188)
 *   /nim/...   -> NVIDIA NIM (NIM_URL, default https://ai.api.nvidia.com/v1)
 *
 * Usage:
 *   node comfy-proxy.mjs
 *   COMFY_URL=http://127.0.0.1:8188 PORT=8189 node comfy-proxy.mjs
 *
 * Quill falls back to port 8189 automatically for both providers when the
 * direct browser request is blocked.
 */

import http from 'node:http';
import { Readable } from 'node:stream';

const COMFY_URL = process.env.COMFY_URL || 'http://127.0.0.1:8188';
const NIM_URL = process.env.NIM_URL || 'https://ai.api.nvidia.com/v1';
const PORT = Number(process.env.PORT || 8189);
const HOST = process.env.HOST || undefined; // undefined = all interfaces (IPv4 + IPv6 loopback)
const TOKEN = process.env.COMFY_BRIDGE_TOKEN || '';
const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS || '')
	.split(',')
	.map((h) => h.trim().toLowerCase())
	.filter(Boolean);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

const upstreamBase = COMFY_URL.replace(/\/+$/, '');
const nimUpstreamBase = NIM_URL.replace(/\/+$/, '');

function resolveUpstream(urlPath) {
	const path = urlPath || '/';
	if (path === '/nim' || path.startsWith('/nim/') || path.startsWith('/nim?')) {
		const rest = path.slice(4) || '/';
		return {
			label: 'NVIDIA NIM',
			target: `${nimUpstreamBase}${rest.startsWith('/') ? rest : `/${rest}`}`
		};
	}
	return { label: 'ComfyUI', target: `${upstreamBase}${path}` };
}

function corsHeaders(req) {
	const requestedHeaders = req.headers['access-control-request-headers'];
	return {
		'Access-Control-Allow-Origin': '*',
		'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, PATCH, OPTIONS',
		'Access-Control-Allow-Headers': requestedHeaders || 'Content-Type, Authorization',
		'Access-Control-Allow-Private-Network': 'true',
		'Access-Control-Max-Age': '86400'
	};
}

function isAllowedHost(req) {
	if (HOST && HOST !== '127.0.0.1' && HOST !== 'localhost' && HOST !== '::') return true;
	const hostHeader = (req.headers.host || '').toLowerCase();
	const hostname = hostHeader.startsWith('[')
		? hostHeader.split(']')[0] + ']'
		: hostHeader.split(':')[0];
	if (LOOPBACK_HOSTS.has(hostname)) return true;
	// Tailscale Serve / Funnel and Cloudflare Quick Tunnels forward their own Host.
	if (hostname.endsWith('.ts.net') || hostname.endsWith('.trycloudflare.com')) return true;
	return ALLOWED_HOSTS.includes('*') || ALLOWED_HOSTS.includes(hostname);
}

const server = http.createServer(async (req, res) => {
	const cors = corsHeaders(req);

	if (!isAllowedHost(req)) {
		res.writeHead(403, { ...cors, 'Content-Type': 'text/plain' });
		res.end('Forbidden: host not allowed by comfy-proxy (set ALLOWED_HOSTS to override)');
		return;
	}

	if (req.method === 'OPTIONS') {
		res.writeHead(204, cors);
		res.end();
		return;
	}

	if (TOKEN) {
		const provided =
			req.headers['x-quill-token'] ||
			(String(req.headers.authorization || '').replace(/^Bearer\s+/i, '') || '');
		if (provided !== TOKEN) {
			res.writeHead(401, { ...cors, 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ error: 'Unauthorized: invalid bridge token' }));
			return;
		}
	}

	const { target, label } = resolveUpstream(req.url || '/');
	const headers = { ...req.headers };
	delete headers.host;
	delete headers.origin;
	delete headers.referer;
	delete headers['sec-fetch-site'];
	delete headers['sec-fetch-mode'];
	delete headers['sec-fetch-dest'];

	try {
		const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
		const upstream = await fetch(target, {
			method: req.method,
			headers,
			body: hasBody ? Readable.toWeb(req) : undefined,
			duplex: hasBody ? 'half' : undefined
		});

		const outHeaders = { ...cors };
		const contentType = upstream.headers.get('content-type');
		if (contentType) outHeaders['Content-Type'] = contentType;
		const contentLength = upstream.headers.get('content-length');
		if (contentLength) outHeaders['Content-Length'] = contentLength;
		const cacheControl = upstream.headers.get('cache-control');
		if (cacheControl) outHeaders['Cache-Control'] = cacheControl;

		res.writeHead(upstream.status, outHeaders);
		if (upstream.body) {
			Readable.fromWeb(upstream.body).pipe(res);
		} else {
			res.end();
		}
	} catch (err) {
		console.error('[comfy-proxy]', req.method, req.url, err?.message || err);
		if (!res.headersSent) {
			res.writeHead(502, { ...cors, 'Content-Type': 'application/json' });
			res.end(
				JSON.stringify({
					error:
						label === 'NVIDIA NIM'
							? `Could not reach NVIDIA NIM at ${nimUpstreamBase}.`
							: `Could not reach ComfyUI at ${upstreamBase}. Is ComfyUI running?`,
					detail: err?.message || String(err)
				})
			);
		} else {
			res.end();
		}
	}
});

server.listen(PORT, HOST, () => {
	const address = server.address();
	const bound = typeof address === 'object' && address ? address.address : HOST || 'localhost';
	const shownHost = bound === '::' || bound === '0.0.0.0' ? 'localhost' : bound;
	console.log(
		`[comfy-proxy] http://${shownHost}:${PORT} -> ${upstreamBase} | /nim -> ${nimUpstreamBase}${TOKEN ? ' (token required)' : ''}`
	);
});
