import { Suspense } from "react";
import TrainingView from "@/components/TrainingView";
export const metadata = { title: "Plano de treino 3×3" };
export default function Page() {
  return (
    <Suspense fallback={null}>
      <TrainingView />
    </Suspense>
  );
}
