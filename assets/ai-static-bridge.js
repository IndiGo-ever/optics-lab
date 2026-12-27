/*
 * Static deployment bridge for the AI assistant.
 *
 * The original project expects server.py to expose /api/token, /api/verify-key
 * and /api/chat. GitHub Pages is static, so those endpoints do not exist there.
 * This bridge keeps the same request/response contract and forwards requests
 * directly to DeepSeek using the API key that the user configured in the
 * browser. The key is never stored in this repository or sent to the site
 * owner's server.
 */
(function () {
  'use strict';

  var DEEPSEEK_URL = 'https://api.deepseek.com/v1/chat/completions';
  var originalFetch = window.fetch.bind(window);

  var ERROR_HINTS = {
    401: 'API Key 无效或已过期，请点击右上角 ⚙️ 重新配置',
    402: 'API 账户余额不足，请前往 platform.deepseek.com 充值',
    403: 'API Key 无权限访问该资源',
    429: '请求过于频繁，请稍后再试',
    500: 'DeepSeek 服务器内部错误，请稍后重试',
    503: 'DeepSeek 服务暂时不可用，请稍后重试'
  };

  function jsonResponse(status, body) {
    return new Response(JSON.stringify(body), {
      status: status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  function errorResponse(status, message) {
    return jsonResponse(status, { error: message });
  }

  function getHeaders(input, init) {
    var headers = new Headers();
    if (input && input.headers instanceof Headers) {
      input.headers.forEach(function (value, key) { headers.set(key, value); });
    } else if (input && input.headers) {
      new Headers(input.headers).forEach(function (value, key) { headers.set(key, value); });
    }
    if (init && init.headers) {
      new Headers(init.headers).forEach(function (value, key) { headers.set(key, value); });
    }
    return headers;
  }

  function getRequestUrl(input) {
    if (typeof input === 'string') return new URL(input, window.location.href);
    if (input && input.url) return new URL(input.url, window.location.href);
    return new URL(String(input), window.location.href);
  }

  function getDeepSeekError(status, data) {
    var message = '';
    if (data && data.error) {
      message = typeof data.error === 'string' ? data.error : (data.error.message || '');
    }
    if (!message) message = 'DeepSeek 返回 HTTP ' + status;
    var hint = ERROR_HINTS[status];
    return hint ? message + ' | ' + hint : message;
  }

  function callDeepSeek(apiKey, payload) {
    return originalFetch(DEEPSEEK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey
      },
      body: JSON.stringify(payload),
      mode: 'cors',
      credentials: 'omit'
    });
  }

  function verifyKey(apiKey) {
    if (!apiKey || !apiKey.startsWith('sk-') || apiKey.length < 30) {
      return Promise.resolve(jsonResponse(400, { valid: false, error: 'Key 格式无效' }));
    }
    return callDeepSeek(apiKey, {
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: 'hi' }],
      max_tokens: 1,
      stream: false
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (response.ok && data && data.choices) {
          return jsonResponse(200, { valid: true });
        }
        return jsonResponse(response.status || 401, {
          valid: false,
          error: response.ok ? 'DeepSeek 返回数据异常' : getDeepSeekError(response.status, data)
        });
      });
    }).catch(function (error) {
      return jsonResponse(502, {
        valid: false,
        error: '无法连接 DeepSeek 服务器：' + (error && error.message ? error.message : String(error))
      });
    });
  }

  function chat(apiKey, bodyText) {
    var apiKeyClean = (apiKey || '').trim();
    if (!apiKeyClean) {
      return Promise.resolve(jsonResponse(200, {
        source: 'guest',
        content: '当前是纯静态网页版，在线 AI 导师需要先配置你自己的 DeepSeek API Key。\n\n' +
          '👉 点击 AI 窗口右上角的 ⚙️ → 输入 Key。Key 只保存在你的浏览器里，不会上传到这个平台。\n' +
          '免费注册与创建 Key：https://platform.deepseek.com/api_keys\n\n' +
          '配套的预设问答库可以直接使用；五个实验和统一分析页面不需要 Key。'
      }));
    }

    var payload;
    try {
      payload = JSON.parse(bodyText || '{}');
    } catch (error) {
      return Promise.resolve(errorResponse(400, '请求体不是有效 JSON'));
    }

    if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
      return Promise.resolve(errorResponse(400, '请求体缺少 messages'));
    }

    payload.model = 'deepseek-chat';
    payload.stream = false;
    if (typeof payload.temperature === 'number' && payload.temperature > 1.5) {
      payload.temperature = 0.6;
    }

    return callDeepSeek(apiKeyClean, payload).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          return errorResponse(response.status, getDeepSeekError(response.status, data));
        }
        var content = data && data.choices && data.choices[0] &&
          data.choices[0].message && data.choices[0].message.content;
        if (!content) {
          return errorResponse(502, 'DeepSeek 返回了空回答，请稍后重试');
        }
        var result = { content: content, source: 'user_key' };
        if (data.usage && typeof data.usage.total_tokens === 'number') {
          result.tokens_used = data.usage.total_tokens;
        }
        return jsonResponse(200, result);
      });
    }).catch(function (error) {
      return errorResponse(502,
        '无法连接 DeepSeek 聊天服务：' + (error && error.message ? error.message : String(error)));
    });
  }

  window.fetch = function (input, init) {
    var url;
    try {
      url = getRequestUrl(input);
    } catch (error) {
      return originalFetch(input, init);
    }

    if (!url.pathname.startsWith('/api/')) return originalFetch(input, init);

    var headers = getHeaders(input, init);

    if (url.pathname === '/api/token') {
      return Promise.resolve(jsonResponse(200, { token: 'static-page' }));
    }

    if (url.pathname === '/api/health') {
      return Promise.resolve(jsonResponse(200, {
        status: 'ok',
        mode: 'static',
        server_key_configured: false,
        guest_chat_available: false
      }));
    }

    if (url.pathname === '/api/verify-key') {
      return verifyKey((headers.get('X-Api-Key') || '').trim());
    }

    if (url.pathname === '/api/chat') {
      var apiKey = (headers.get('X-Api-Key') || '').trim();
      var bodyPromise;
      if (init && typeof init.body === 'string') {
        bodyPromise = Promise.resolve(init.body);
      } else if (input instanceof Request) {
        bodyPromise = input.clone().text();
      } else {
        bodyPromise = Promise.resolve('');
      }
      return bodyPromise.then(function (bodyText) {
        return chat(apiKey, bodyText);
      });
    }

    return Promise.resolve(errorResponse(404, '未知接口'));
  };
})();
