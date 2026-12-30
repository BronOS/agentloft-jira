// All this plugin knows of the network: Atlassian's addresses, and the one fetch. Everything goes through http.js. A test puts
// testkit/jira/atlassian.js in this file's place, so no test reaches Atlassian.
//
// The addresses: https://developer.atlassian.com/cloud/jira/platform/basic-auth-for-rest-apis/ (the person's own site, for a token without
// scopes) and https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/ (the gateway, for one with).

/** Where a token with scopes is taken, below `/ex/jira/<cloud id>`. */
export const GATEWAY = 'https://api.atlassian.com'
/** Where an attachment's redirect leads. It never gets the token. */
export const MEDIA = 'https://api.media.atlassian.com'
/** @param {string} host the person's Jira, checked @returns {string} */
export const siteOf = (host) => `https://${host}`

/** @param {string} url @param {RequestInit} init @returns {Promise<Response>} */
export const send = (url, init) => fetch(url, init)
