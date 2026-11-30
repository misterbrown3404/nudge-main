import Image from "next/image";

type ProviderLogoProps = {
  provider: "github" | "todoist";
  size?: number;
  className?: string;
};

/** Official, locally hosted marks. The surrounding provider name supplies the label. */
export function ProviderLogo({ provider, size = 28, className }: ProviderLogoProps) {
  return <Image src={`/brands/${provider}.svg`} width={size} height={provider === "github" ? Math.round(size * 96 / 98) : size} alt="" className={className} />;
}
