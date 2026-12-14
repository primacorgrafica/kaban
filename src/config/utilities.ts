export interface UtilityLink {
  id: string;
  label: string;
  url: string;
  description?: string;
  badge?: string;
}

export interface UtilitySubMenu {
  id: string;
  title?: string;
  links: UtilityLink[];
}

/**
 * Configuração dos Menus e Sub-menus de Utilidades.
 * Os links configurados aqui abrirão em uma nova aba (_blank).
 */
export const UTILITIES_CONFIG: UtilitySubMenu[] = [
  {
    id: "utilidades-primacor",
    title: "", // Exibe direto os botões
    links: [
      {
        id: "primaflow-3d",
        label: "PRIMAFLOW 3D",
        url: "https://primacor3d.vercel.app/",
        badge: "3D",
      },
      {
        id: "estamparia",
        label: "ESTAMPARIA",
        url: "https://estamparia.vercel.app",
      },
      {
        id: "aprovacao-cliente",
        label: "APROVAÇÃO CLIENTE",
        url: "https://embalagensprimacor.lovable.app/admin",
      },
      {
        id: "calcular-lombada",
        label: "CALCULAR LOMBADA",
        url: "https://calcularlombada.vercel.app/",
      },
      {
        id: "flipbook",
        label: "FLIPBOOK",
        url: "https://flipbookprimacor.vercel.app/",
        badge: "PDF",
      },
    ],
  },
];
