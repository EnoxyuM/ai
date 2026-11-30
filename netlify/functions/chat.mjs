const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const XAI_API_URL = 'https://api.x.ai/v1/chat/completions';
const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MODELSCOPE_API_URL = 'https://api-inference.modelscope.cn/v1/chat/completions';

function jsonError(message, status, corsHeaders, extra = {}) {
    return new Response(JSON.stringify({ error: message, ...extra }), {
        status,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
    });
}

async function upstreamErrorResponse(response, corsHeaders, provider) {
    const rawText = await response.text().catch(() => '');
    let message = '';
    try {
        const data = JSON.parse(rawText);
        const err = data.error;
        message = (typeof err === 'string' ? err : err?.message)
            || data.message
            || (Array.isArray(data.errors) && data.errors[0] && data.errors[0].message)
            || '';
    } catch (e) {}
    if (!message) message = rawText ? rawText.slice(0, 500) : `${provider} API error`;
    return jsonError(message, response.status, corsHeaders, { provider });
}

export default async (req) => {
    const allowedOrigins = ['https://enoxyum.github.io', 'https://enoxy-ai.netlify.app'];
    const origin = req.headers.get('Origin');
    const extensionToken = req.headers.get('X-Extension-Token');

    let isAllowed = false;

    if (origin && allowedOrigins.includes(origin)) {
        isAllowed = true;
    }
    else if (origin && origin.startsWith('chrome-extension://')) {
        if (extensionToken === 'ai-chat-ext-2026') {
            isAllowed = true;
        }
    }
    else if (!origin) {
        isAllowed = true;
    }

    // Static "*" on purpose: Netlify caches function responses and its cache key
    // does not include Origin (netlify-vary: query), so echoing the request origin
    // can leak a cached value for another origin. Access is still restricted by
    // the allowlist above. no-store keeps AI answers out of the cache.
    const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Extension-Token',
        'Access-Control-Max-Age': '86400',
        'Cache-Control': 'no-store',
    };

    if (req.method === 'OPTIONS') {
        return new Response(null, { headers: corsHeaders });
    }

    if (!isAllowed) {
        return new Response('Forbidden Origin', { status: 403, headers: corsHeaders });
    }

    if (req.method !== 'POST') {
        return new Response('Not Found', { status: 404, headers: corsHeaders });
    }

    try {
        const { contents, model, webSearch, key, systemPrompt, apiType, accountId } = await req.json();

        if (!key || typeof key !== 'string' || key.trim() === '') {
            return jsonError('Missing or invalid API key', 400, corsHeaders);
        }

        if (!contents || !Array.isArray(contents)) {
            return jsonError('Invalid or missing contents structure', 400, corsHeaders);
        }

        const selectedModel = model || 'gemini-3.5-flash';
        const trimmedKey = key.trim();
        const lowerKey = trimmedKey.toLowerCase();

        const OPENAI_TYPES = ['grok', 'openrouter', 'modelscope', 'cloudflare'];
        const isOpenAiCompatible = OPENAI_TYPES.includes(apiType)
            || selectedModel.startsWith('qwen')
            || selectedModel.startsWith('grok')
            || selectedModel.startsWith('@cf/');

        if (isOpenAiCompatible) {
            let apiUrl, provider;

            if (apiType === 'openrouter') {
                provider = 'openrouter'; apiUrl = OPENROUTER_API_URL;
            } else if (apiType === 'modelscope') {
                provider = 'modelscope'; apiUrl = MODELSCOPE_API_URL;
            } else if (apiType === 'cloudflare' || selectedModel.startsWith('@cf/')) {
                provider = 'cloudflare';
                const acc = (accountId || '').trim();
                if (!acc) {
                    return jsonError('Cloudflare Account ID is required. Add it in the API key form (field "Account ID").', 400, corsHeaders, { provider });
                }
                apiUrl = `https://api.cloudflare.com/client/v4/accounts/${acc}/ai/run/${selectedModel}`;
            } else {
                const isGroqKey = lowerKey.startsWith('gsk_');
                const isXaiKey = lowerKey.startsWith('xai-');
                if (selectedModel.startsWith('grok')) {
                    apiUrl = XAI_API_URL; provider = 'xai';
                } else if (isXaiKey && !isGroqKey) {
                    apiUrl = XAI_API_URL; provider = 'xai';
                } else {
                    apiUrl = GROQ_API_URL; provider = 'groq';
                }
                if (provider === 'groq' && isXaiKey) {
                    return jsonError(`Model "${selectedModel}" is hosted on Groq, but an xAI (Grok) key was provided. Add a Groq API key (gsk_...) from console.groq.com via "Add API".`, 400, corsHeaders, { provider });
                }
                if (provider === 'xai' && isGroqKey) {
                    return jsonError(`Model "${selectedModel}" is hosted on xAI (Grok), but a Groq key was provided. Add an xAI API key (xai-...) from console.x.ai via "Add API".`, 400, corsHeaders, { provider });
                }
            }

            const messages = [];

            if (systemPrompt && typeof systemPrompt === 'string' && systemPrompt.trim() !== '') {
                messages.push({ role: 'system', content: systemPrompt.trim() });
            }

            contents.forEach(item => {
                const role = item.role === 'model' ? 'assistant' : 'user';
                let textParts = [];
                let imageParts = [];

                if (Array.isArray(item.parts)) {
                    item.parts.forEach(p => {
                        if (p.text) textParts.push(p.text);
                        if (p.inlineData) {
                            imageParts.push({
                                type: 'image_url',
                                image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` }
                            });
                        }
                    });
                }

                let msg;
                if (imageParts.length > 0) {
                    const contentArray = [];
                    if (textParts.length > 0) contentArray.push({ type: 'text', text: textParts.join('\n') });
                    imageParts.forEach(img => contentArray.push(img));
                    msg = { role, content: contentArray };
                } else {
                    msg = { role, content: textParts.join('\n') };
                }

                if (provider === 'openrouter' && role === 'assistant' && Array.isArray(item.reasoningDetails) && item.reasoningDetails.length) {
                    msg.reasoning_details = item.reasoningDetails;
                }

                messages.push(msg);
            });

            const requestBody = { messages, stream: true };
            if (provider !== 'cloudflare') requestBody.model = selectedModel;
            if (provider === 'openrouter') requestBody.reasoning = { enabled: true };

            if (provider === 'groq') {
                // Groq default max_completion_tokens is only 1024 and reasoning counts inside it.
                if (selectedModel.startsWith('openai/gpt-oss')) {
                    // GPT-OSS does NOT support reasoning_format; reasoning comes in `reasoning`.
                    requestBody.max_completion_tokens = 32768;
                    requestBody.reasoning_effort = 'low';
                } else {
                    requestBody.max_completion_tokens = 16384;
                    requestBody.reasoning_format = 'parsed';
                    requestBody.reasoning_effort = 'low';
                }
            }

            if (provider === 'cloudflare') {
                requestBody.max_completion_tokens = 32768;
                if (selectedModel.startsWith('@cf/qwen/')) requestBody.reasoning_effort = 'medium';
            }

            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${trimmedKey}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(requestBody)
            });

            if (!response.ok) {
                return upstreamErrorResponse(response, corsHeaders, provider);
            }

            return new Response(response.body, {
                status: 200,
                headers: {
                    ...corsHeaders,
                    'Content-Type': 'text/event-stream',
                    'Connection': 'keep-alive',
                }
            });
        }

        const googleApiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${selectedModel}:streamGenerateContent?key=${trimmedKey}&alt=sse`;

        const geminiRequestBody = {
            contents: contents
        };

        if (selectedModel.startsWith('gemini')) {
            geminiRequestBody.generationConfig = {
                temperature: 1.0,
                maxOutputTokens: 65536,
                thinkingConfig: {
                    includeThoughts: true
                }
            };

            if (selectedModel.includes('3.5') || selectedModel.includes('3.1')) {
                geminiRequestBody.generationConfig.thinkingConfig.thinkingLevel = "high";
            } else if (selectedModel.includes('gemini-3')) {
                if (selectedModel.includes('flash')) {
                    geminiRequestBody.generationConfig.thinkingConfig.thinkingLevel = "medium";
                } else {
                    geminiRequestBody.generationConfig.thinkingConfig.thinkingLevel = "high";
                }
            } else if (selectedModel.includes('2.5')) {
                geminiRequestBody.generationConfig.thinkingConfig.thinkingBudget = 16384;
            }
        }

        if (systemPrompt && typeof systemPrompt === 'string' && systemPrompt.trim() !== '') {
            geminiRequestBody.systemInstruction = {
                parts: [
                    {
                        text: systemPrompt.trim()
                    }
                ]
            };
        }

        if (webSearch === true) {
            geminiRequestBody.tools = [
                {
                    googleSearch: {}
                }
            ];
        }

        const response = await fetch(googleApiUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(geminiRequestBody)
        });

        if (!response.ok) {
            return upstreamErrorResponse(response, corsHeaders, 'gemini');
        }

        return new Response(response.body, {
            status: 200,
            headers: {
                ...corsHeaders,
                'Content-Type': 'text/event-stream',
                'Connection': 'keep-alive',
            }
        });

    } catch (error) {
        return jsonError(error.message, 500, corsHeaders);
    }
};
