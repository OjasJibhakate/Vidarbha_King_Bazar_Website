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
  const handler = await getHandler();
  return handler(event, context);
};
