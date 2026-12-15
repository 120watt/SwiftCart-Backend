import {
  BookOpen,
  Cpu,
  Dumbbell,
  Home,
  Package,
  Shirt,
} from "lucide-react";

export function ProductCategoryIcon({
  category,
  size = 18,
}: {
  category: string;
  size?: number;
}) {
  switch (category.toLowerCase()) {
    case "electronics":
      return <Cpu size={size} aria-hidden="true" />;
    case "books":
      return <BookOpen size={size} aria-hidden="true" />;
    case "home":
      return <Home size={size} aria-hidden="true" />;
    case "apparel":
      return <Shirt size={size} aria-hidden="true" />;
    case "sports":
      return <Dumbbell size={size} aria-hidden="true" />;
    default:
      return <Package size={size} aria-hidden="true" />;
  }
}
