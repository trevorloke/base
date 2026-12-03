// The words Website numbers answers with (English; the desk's screen has
// its own in shared/i18n/en/website.js). Kept apart from public.js so the
// i18n guard counts none there.
export const W = {
  notFound: 'Not found',
  managersOnly: 'Only a manager can change this',
  managerTurnsOn: 'A manager of the campaign turns this on',
  noArea: 'Website numbers are for managers and staff — ask a manager under Admin → Permissions',
  badRange: 'Choose a range of at most 400 days',
  badId: (what) => `That doesn’t look like a ${what} id`,
  badOrigin: 'An allowed address is https://… with no path',
  tooManyOrigins: 'At most 5 addresses',
  origin: 'This address may not send visits here',
  tooMany: 'Too many requests',
  tooBig: 'Too big',
  badBody: 'Send one visit as JSON',
  // The Monday email (jobs.js), to the campaign's managers.
  weeklySubject: (org) => `Your website last week · ${org}`,
  weeklyText: ({ first, org, visitors, prev, views, conversions, raised, link }) => `Hi ${first},\n\n`
    + `Last week ${org}’s website had ${visitors} visitors (the week before: ${prev}) and ${views} page views.\n`
    + `People sent ${conversions} forms from it${raised ? `, and gave ${raised} online` : ''}.\n\n`
    + `The whole picture, by day, page and source: ${link}\n\n`
    + 'You get this because a manager turned on the weekly email under Website → Numbers. Turn it off there.\n',
  there: 'there',
};
