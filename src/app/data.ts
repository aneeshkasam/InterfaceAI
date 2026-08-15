export type DemoMember = {
  id: string;
  name: string;
  status: "Active" | "Restricted";
  savingsBalance: string;
  maskedAccount: string;
};

export const demoMembers: Record<string, DemoMember> = {
  "10001": {
    id: "10001",
    name: "Alex Morgan",
    status: "Active",
    savingsBalance: "$1,842.53",
    maskedAccount: "•••• 4421",
  },
  "10002": {
    id: "10002",
    name: "Jordan Lee",
    status: "Restricted",
    savingsBalance: "$92.18",
    maskedAccount: "•••• 9014",
  },
  "30003": {
    id: "30003",
    name: "Casey Rivera",
    status: "Active",
    savingsBalance: "$7,004.11",
    maskedAccount: "•••• 1170",
  },
};
