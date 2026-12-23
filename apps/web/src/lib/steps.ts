/** The SDK names its steps for developers. This is what the pages call them. */
const PLAIN: Record<string, string> = {
  'Read gate root from BNB testnet': 'Read the group from BNB testnet',
  'Fetch gate policy': 'Fetch the group’s description',
  'Download the whole group snapshot': 'Download the whole member list',
  'Request a one-time challenge': 'Ask for a one-time question',
  'Verify the proof': 'Send the proof',
  'Fetch protected content': 'Fetch members’ content',
  'Submit the redemption': 'Hand in the claim',
  'Check redemption status': 'Ask how the claim is going',
  'Read action state from BNB testnet': 'Read the places left from BNB testnet',
  'Confirm the ticket on BNB testnet': 'Read your ticket from BNB testnet',
  'Enrol with an invitation': 'Join with an invitation',
  'Read service health': 'Ask how the service is doing'
};
export const plainStep = (label: string): string => PLAIN[label] ?? label;
/** Where a protected request goes. The first flow is the only one the browser takes to the chain. */
export const destination = (flow: string): string => (flow === 'F1' ? 'BNB testnet' : 'Service');
