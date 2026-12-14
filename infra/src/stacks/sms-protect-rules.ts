// Country rules of the SMS protect configuration (AWS3).
//
// Verification codes only go to Mexico. A new protect configuration allows
// every country, and the API takes no "block the rest" default, so every
// other country has to be blocked one by one. A fixed list in the template
// (the first version of AWS3) was refused by the service on the staging
// deploy: "INVALID_PARAMETER Fields=countryRuleSetUpdates", without saying
// which code. The list of the user guide is not the list the API accepts.
//
// So the rules are set by a custom resource that asks the service for its own
// list (GetProtectConfigurationCountryRuleSet returns every country it knows),
// blocks all of them except Mexico, and reads the rules back to check. It also
// covers countries AWS adds later, on the next deploy. If the service returns
// too few countries, or anything other than Mexico is left open, the deploy
// fails instead of leaving the door open.

/** The only country verification SMS go to. */
export const SMS_DESTINATION_COUNTRY = 'MX';

/**
 * Fewer countries than this in the service's list means the API did not
 * return the full list (AWS sends SMS to about 215): the handler fails.
 */
export const MIN_KNOWN_COUNTRIES = 100;

/**
 * Source of the custom resource's Lambda function (CommonJS, inline in the
 * template, so it stays under the 4 KB limit of ZipFile). `run` takes the API
 * as an argument so the tests can drive it with a fake; `handler` uses the
 * AWS SDK v3 that the Node.js runtime ships.
 */
export const PROTECT_RULES_HANDLER = `'use strict';
const MIN_KNOWN = ${MIN_KNOWN_COUNTRIES};
const MAX_UPDATES = 300;

async function run(event, api) {
  if (event.RequestType === 'Delete') return { PhysicalResourceId: event.PhysicalResourceId };
  const id = event.ResourceProperties.ProtectConfigurationId;
  const allowed = event.ResourceProperties.AllowedCountry;
  const current = await api.get(id);
  const countries = Object.keys(current);
  if (countries.length < MIN_KNOWN || !countries.includes(allowed)) {
    throw new Error('The protect configuration lists ' + countries.length + ' countries' +
      (countries.includes(allowed) ? '' : ' and not ' + allowed) + '; refusing to continue');
  }
  const wanted = (c) => (c === allowed ? 'ALLOW' : 'BLOCK');
  const pending = countries.filter((c) => (current[c] || {}).ProtectStatus !== wanted(c));
  for (let i = 0; i < pending.length; i += MAX_UPDATES) {
    const updates = {};
    for (const c of pending.slice(i, i + MAX_UPDATES)) updates[c] = { ProtectStatus: wanted(c) };
    await api.update(id, updates);
  }
  const after = await api.get(id);
  // Every country of the first read must come back with its status, and
  // nothing new may be open: a short second read is not a pass.
  const known = new Set(countries.concat(Object.keys(after)));
  const open = [...known].filter((c) => (after[c] || {}).ProtectStatus !== wanted(c));
  if (open.length > 0) {
    throw new Error('Countries not as expected after the update: ' + open.join(','));
  }
  console.log('Protect configuration ' + id + ': ' + allowed + ' allowed, ' +
    (countries.length - 1) + ' countries blocked, ' + pending.length + ' changed');
  return {
    PhysicalResourceId: id + '/sms/' + allowed,
    Data: { BlockedCountries: String(countries.length - 1) },
  };
}

function sdkApi() {
  const sdk = require('@aws-sdk/client-pinpoint-sms-voice-v2');
  const client = new sdk.PinpointSMSVoiceV2Client({});
  const base = (id) => ({ ProtectConfigurationId: id, NumberCapability: 'SMS' });
  return {
    get: async (id) =>
      (await client.send(new sdk.GetProtectConfigurationCountryRuleSetCommand(base(id))))
        .CountryRuleSet || {},
    update: (id, updates) =>
      client.send(new sdk.UpdateProtectConfigurationCountryRuleSetCommand(
        Object.assign(base(id), { CountryRuleSetUpdates: updates }))),
  };
}

exports.run = run;
exports.handler = (event) => run(event, sdkApi());
`;
