const serverless = require('serverless-http');

// Tell the app it is running inside a function so it skips its own compression
// middleware. Netlify compresses at the edge, and double-compressing here
// produced a corrupt body (browsers received 0 bytes).
process.env.RUN_AS_FUNCTION = '1';

let handlerPromise = null;

function getHandler() {
  if (!handlerPromise) {
    handlerPromise = (async () => {
      // This file lives in netlify/functions/, so the app root is two levels up.
      const { getApp } = require('../../server');
      const app = await getApp();
      return serverless(app, {
        binary: false,
        request(request, event) {
          return request;
        }
      });
    })();
  }
  return handlerPromise;
}

exports.handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;

  // If initialisation fails (usually a missing DATABASE_URL), answer with a
  // readable page instead of Netlify's generic "This function has crashed".
  // The message names the actual cause, which is far easier to act on.
  let handler;
  try {
    handler = await getHandler();
  } catch (err) {
    const message = (err && err.message) || String(err);
    console.error('[startup]', message);
    return {
      statusCode: 500,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
      body:
        'The site could not start.\n\n' +
        message +
        '\n\nCheck the Netlify environment variables, then redeploy.'
    };
  }

  return handler(event, context);
};
