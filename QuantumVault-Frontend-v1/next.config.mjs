/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(process.env.QV_LOCAL_PREVIEW === "1" ? {} : { output: "export" }),
  experimental: { useTypeScriptCli: false },
  ...(process.env.QV_LOCAL_PREVIEW === "1" ? {
    distDir: ".next-local-preview",
    async rewrites() {
      return [
        { source: "/api-proxy/:path*", destination: `${process.env.QV_PREVIEW_API_URL}:path*` },
        { source: "/storage-proxy/:path*", destination: "https://quantumvaultfresh-quantumvaultstoraged4f3428e-opgckhpdtyya.s3.us-east-1.amazonaws.com/:path*" },
      ]
    },
  } : {}),
  images: {
    unoptimized: true,
  },
}

export default nextConfig
