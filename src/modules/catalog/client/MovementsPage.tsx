import { ArrowLeftRight, X } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { errorMessage } from "@/app/lib/api";
import { useFormat } from "@/app/lib/format";
import { Button, buttonVariants, EmptyState, ErrorState, PageHeader, Spinner, Table, Td, Th, Tr } from "@/app/ui";
import { MOVEMENT_REASON_LABELS, type Product } from "../shared/schema";
import { useMovements, useProduct } from "./api";
import { ReasonBadge, SignedQuantity } from "./parts";

const LIMIT = 200;

/** The stock ledger: every receipt, sale, return, adjustment and count, newest first. */
export default function MovementsPage() {
  const format = useFormat();
  const [params, setParams] = useSearchParams();
  const productId = params.get("productId") || undefined;
  const movements = useMovements({ productId, limit: LIMIT });
  const product = useProduct(productId ?? "");
  const productName = product.data?.product.name ?? movements.data?.[0]?.productName;
  const empty = movements.data?.length === 0;

  return (
    <div>
      <PageHeader title="Stock movements" description="Deliveries, invoice sales, returns, adjustments and counts, newest first." />
      {productId ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <p className="max-w-full min-w-0 truncate text-sm">
            <span className="text-muted-foreground">Product: </span>
            {productName ? (
              <Link to={`/app/catalog/products/${productId}`} className="font-medium hover:text-primary hover:underline">
                {productName}
              </Link>
            ) : product.isError ? (
              "unknown"
            ) : (
              "…"
            )}
          </p>
          <Button size="sm" variant="ghost" icon={<X />} onClick={() => setParams({})}>
            Show all movements
          </Button>
        </div>
      ) : null}
      {movements.error ? <ErrorState error={movements.error} retry={() => movements.refetch()} /> : null}
      {movements.isLoading || (empty && product.isLoading) ? <Spinner /> : null}
      {empty && !productId ? (
        <EmptyState icon={<ArrowLeftRight />} title="No stock movements yet" description="Receive stock on a product page. Issued invoices deduct stock here automatically." />
      ) : null}
      {empty && productId && !product.isLoading ? (
        <EmptyState
          icon={<ArrowLeftRight />}
          title={`No stock movements for ${productName ?? "this product"}`}
          description={product.data ? whyEmpty(product.data.product) : errorMessage(product.error)}
          action={
            product.data ? (
              <Link to={`/app/catalog/products/${productId}`} className={buttonVariants({ variant: "outline" })}>
                Open product
              </Link>
            ) : null
          }
        />
      ) : null}
      {movements.data && movements.data.length > 0 ? (
        <>
          <Table>
            <thead>
              <tr>
                <Th className="hidden sm:table-cell">When</Th>
                <Th>Product</Th>
                <Th className="hidden sm:table-cell">Reason</Th>
                <Th align="right">Quantity</Th>
                <Th className="hidden md:table-cell">Note</Th>
                <Th className="hidden lg:table-cell">By</Th>
              </tr>
            </thead>
            <tbody>
              {movements.data.map((movement) => (
                <Tr key={movement.id}>
                  <Td className="hidden whitespace-nowrap text-foreground/80 sm:table-cell">
                    <time dateTime={movement.createdAt}>{format.dateTime(movement.createdAt)}</time>
                  </Td>
                  {/* On phones the date and the reason move under the product and the quantity. */}
                  <Td className="align-top max-sm:wrap-anywhere sm:align-middle">
                    <Link to={`/app/catalog/products/${movement.productId}`} className="font-medium text-foreground hover:text-primary hover:underline">
                      {movement.productName}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      <span className="sm:hidden">
                        <time dateTime={movement.createdAt}>{format.dateTime(movement.createdAt)}</time> ·{" "}
                      </span>
                      {movement.productSku}
                    </p>
                  </Td>
                  <Td className="hidden sm:table-cell">
                    <ReasonBadge reason={movement.reason} />
                  </Td>
                  <Td align="right" className="align-top sm:align-middle">
                    <SignedQuantity quantity={movement.quantity} unit={movement.unit} />
                    <p className="text-xs text-muted-foreground sm:hidden">{MOVEMENT_REASON_LABELS[movement.reason]}</p>
                  </Td>
                  <Td className="hidden text-foreground/80 md:table-cell">{movement.note || <span className="text-muted-foreground">—</span>}</Td>
                  <Td className="hidden text-foreground/80 lg:table-cell">{movement.createdByName ?? <span className="text-muted-foreground">System</span>}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          {movements.data.length === LIMIT ? <p className="mt-3 text-sm text-muted-foreground">Showing the latest {LIMIT} movements.</p> : null}
        </>
      ) : null}
    </div>
  );
}

/** Why a product has no movements and what to do about it. */
function whyEmpty(product: Product): string {
  if (!product.trackStock) return product.kind === "service" ? "Stock is not tracked for this service." : "Stock is not tracked for this product. Turn on “Track stock” on its page to count it.";
  return "Receive stock on its page. Issued invoices deduct stock here automatically.";
}
