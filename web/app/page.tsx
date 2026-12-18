import Reader from "@/components/Reader";
import { getBook } from "@/lib/book";

export default function Home() {
  const book = getBook();
  return <Reader book={book} />;
}
