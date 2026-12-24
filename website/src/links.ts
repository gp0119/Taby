export const base = import.meta.env.BASE_URL || "/"
export const guides = [
  { slug: "gist", label: "GitHub Gist" },
  { slug: "gitee", label: "Gitee" },
  { slug: "webdav", label: "WebDAV" },
]
export const documents = [...guides.map(({ slug }) => slug), "policy", "CHANGELOG", "SYNC", "README"]
export const github = "https://github.com/gp0119/Taby"
export const web = "https://taby.noters.cn/"
export const chrome =
  "https://chromewebstore.google.com/detail/taby/iifpdfmdgnaogfbdlbmekdphicaaipod"
export const edge =
  "https://microsoftedge.microsoft.com/addons/detail/lamdlnbjndcnmieiclablloigjidalbn"
