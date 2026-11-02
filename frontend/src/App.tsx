import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AppShell } from "./components/shell/AppShell";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchInterval: 5000,
      retry: 1
    }
  }
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppShell />
    </QueryClientProvider>
  );
}

