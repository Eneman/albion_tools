import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { baseName, resourceName } from './data/resources'

/**
 * Tiny i18n layer: English + French UI strings, official item names, and the
 * language toggle. The chosen language is persisted to localStorage and
 * reflected on <html lang>, <title> and the meta description.
 */

const STORAGE_KEY = 'albion-tools:lang'

const STRINGS = {
  en: {
    docTitle: 'Albion Tools · Refining Calculator',
    docDescription:
      'Free Albion Online tools: refining calculator for T2–T8 stone, wood, hide, cotton and ore. Compute the full material chain and track what you are missing.',
    navLabel: 'Tools',
    navLink: 'Refining Calculator',
    langGroup: 'Language',
    lede: 'Pick a refined resource and its enchantment grade, set the quantity you want and tick what you already own at every level — the list of missing materials updates as you type.',
    footer: 'Fan-made tools for Albion Online · Not affiliated with Sandbox Interactive GmbH',
    labelResource: 'Refined resource',
    labelEnchant: 'Enchantment',
    enchant0: '.0 Normal',
    enchant1: '.1 Uncommon',
    enchant2: '.2 Rare',
    enchant3: '.3 Exceptional',
    enchant4: '.4 Pristine',
    stoneHint:
      'Stone blocks cannot be enchanted — this selects the grade of rock you refine, which yields ×2 / ×4 / ×8 blocks.',
    labelQuantity: 'Quantity wanted',
    placeholderSearch: 'Search… e.g. T5 Granite Block',
    placeholderNone: 'Select a resource',
    placeholderQty: 'e.g. 100',
    listboxLabel: 'Refined resources',
    noMatch: 'No resource matches "{q}"',
    emptyResTitle: 'No resource selected',
    emptyResText:
      'Pick a refined resource above — T2 to T8 blocks, planks, leather, cloth or metal bars — and we will list every material in the chain.',
    emptyQtyTitle: 'Enter a quantity',
    emptyQtyText:
      'Tell us how many {name} you want and we will list every material involved.',
    title: 'Refining Calculator',
    panelMaterials: 'Materials needed',
    panelMissing: 'Missing',
    clearOwned: 'Clear owned',
    summaryCraft: 'Crafting',
    thResource: 'Resource',
    thNeeded: 'Needed',
    thOwned: 'You have',
    thMissing: 'Missing',
    ariaOwned: 'How many {name} you already have',
    allGood: 'You already have all the raw materials.',
    // Bulk mode
    modeGroup: 'Mode',
    modeSingle: 'Single chain',
    modeBulk: 'Bulk refine',
    bulkStockTitle: 'Raw stock',
    clearStock: 'Clear stock',
    bulkNote:
      'Enter everything you have gathered — enchanted raws included. Each type and grade climbs to its highest owned tier; stone rocks of any grade feed plain blocks.',
    bulkEmptyTitle: 'No stock entered',
    bulkEmptyText:
      'Fill in the raw resources you own — the tool will plan the climb to the highest tier you have for each type and grade.',
    bulkPlanTitle: 'Planned output',
    craftMaxAll: 'Craft max: all tiers',
    craftMaxAllHint: 'Refine the whole stock from the top tier down — each tier crafts its maximum and leftovers drop to the tier below. The Missing list shows what to gather to use it all.',
    craftMaxAllNote: 'Every tier crafts its maximum from the top down; the Missing list shows what you still need to gather to use all your raw at every tier.',
    craftMaxAllSummary: 'Refined output you keep at each tier once the whole stock has been refined.',
    ariaOwned: 'How many {name} you already have',
    // Screenshot import
    importShot: 'Import screenshot',
    importHint:
      'Fill the grid from a picture of your chest — recognized raw-resource stacks are added to the values already there.',
    importTitle: 'Screenshot import',
    importStageReading: 'Reading the screenshot…',
    importStageGrid: 'Finding the item grid…',
    importStageMatch: 'Identifying resources…',
    importStageNumbers: 'Reading stack sizes…',
    importSummary: '{count} stacks recognized — they will be added to your current stock.',
    importApply: 'Add to stock',
    importCancel: 'Discard',
    importClose: 'Close',
    importErrGrid: 'Could not find the item grid — try a screenshot that shows the chest slots clearly.',
    importErrNone: 'No raw-resource stacks recognized in this image.',
    importErrGeneric: 'Could not read this image — try a full-size screenshot of the chest.',
    // Flip tool
    docTitleFlip: 'Albion Tools · Black Market Flips',
    docDescriptionFlip:
      'Free Albion Online tool: scan your city’s market prices against the Black Market and list every item worth flipping for a profit after sales tax.',
    navLinkFlip: 'Flip',
    titleFlip: 'Black Market Flips',
    ledeFlip:
      'Compare live prices in your city with the Black Market and get the list of items to buy here and instant-sell there — sales tax already deducted.',
    loading: 'Loading…',
    flipServer: 'Server',
    serverWest: 'West',
    serverEast: 'East',
    serverEurope: 'Europe',
    flipCity: 'Your city',
    flipTaxLabel: 'Sales tax',
    taxPremium: 'Premium · 4%',
    taxNormal: 'No Premium · 8%',
    flipScan: 'Scan prices',
    flipScanning: 'Scanning… {done}/{total}',
    flipCategories: 'Categories',
    cat_weapons: 'Weapons',
    cat_armor: 'Armor',
    cat_offhands: 'Off-hands',
    cat_capes: 'Capes',
    cat_bags: 'Bags',
    cat_tools: 'Gathering tools',
    flipNote:
      'Profit = Black Market buy price × (1 − {tax}) − {city} sell price. {count} items scanned.',
    flipProgress: 'Scanning batch {done} of {total}…',
    flipErrorTitle: 'Scan failed',
    flipErrorText: 'Could not reach the price API — check your connection and try again.',
    flipEmptyTitle: 'No scan yet',
    flipEmptyText:
      'Pick your city and the categories to check, then hit “Scan prices” — we will compare {count} items for you.',
    flipNoneTitle: 'No profitable flips right now',
    flipNoneText:
      'Nothing in the selected categories can be bought in {city} and sold to the Black Market for a profit. Try other categories or check back later.',
    flipResults: 'Profitable flips',
    flipCount: '{count} trades',
    flipRule:
      'You can sell a better-quality item into a lower-quality order — each buy is matched to the best order it can fill.',
    flipLegBuy: 'Buy',
    flipLegSell: 'Sell',
    flipBlackMarket: 'Black Market',
    flipUpdated: 'updated {ago}',
    ago_now: 'just now',
    ago_min: '{n} min ago',
    ago_h: '{n} h ago',
    ago_d: '{n} d ago',
    flipTaxLine: 'Sales tax −{tax}',
    q1: 'Normal',
    q2: 'Good',
    q3: 'Outstanding',
    q4: 'Excellent',
    q5: 'Masterpiece',
  },
  fr: {
    docTitle: 'Albion Tools · Calculateur de raffinage',
    docDescription:
      "Outils Albion Online gratuits : calculateur de raffinage pour les ressources T2–T8 (pierre, bois, cuir, fibre, minerai). Calculez toute la chaîne de ressources et suivez ce qui vous manque.",
    navLabel: 'Outils',
    navLink: 'Calculateur de raffinage',
    langGroup: 'Langue',
    lede: "Choisissez une ressource raffinée et son niveau d'enchantement, indiquez la quantité voulue et cochez ce que vous possédez déjà à chaque niveau — la liste des ressources manquantes se met à jour au fil de la frappe.",
    footer: 'Outils fans pour Albion Online · Non affilié à Sandbox Interactive GmbH',
    labelResource: 'Ressource raffinée',
    labelEnchant: 'Enchantement',
    enchant0: '.0 Normal',
    enchant1: '.1 Peu commun',
    enchant2: '.2 Rare',
    enchant3: '.3 Exceptionnel',
    enchant4: '.4 Parfait',
    stoneHint:
      "Les blocs de pierre ne peuvent pas être enchantés — ce choix porte sur le grade de roche raffinée, qui donne ×2 / ×4 / ×8 blocs.",
    labelQuantity: 'Quantité voulue',
    placeholderSearch: 'Rechercher… ex. T5 Bloc de granite',
    placeholderNone: 'Choisissez une ressource',
    placeholderQty: 'ex. 100',
    listboxLabel: 'Ressources raffinées',
    noMatch: "Aucune ressource ne correspond à « {q} »",
    emptyResTitle: 'Aucune ressource sélectionnée',
    emptyResText:
      'Choisissez une ressource raffinée ci-dessus — T2 à T8 : blocs, planches, cuir, tissu ou barres de métal — et nous listerons toutes les ressources de la chaîne.',
    emptyQtyTitle: 'Indiquez une quantité',
    emptyQtyText:
      'Indiquez combien de {name} vous souhaitez fabriquer et nous listerons toutes les ressources concernées.',
    title: 'Calculateur de raffinage',
    panelMaterials: 'Ressources nécessaires',
    panelMissing: 'Manquant',
    clearOwned: 'Réinitialiser',
    summaryCraft: 'Fabrication de',
    thResource: 'Ressource',
    thNeeded: 'Besoin',
    thOwned: 'Vous avez',
    thMissing: 'Manquant',
    ariaOwned: 'Combien de {name} avez-vous déjà',
    allGood: 'Vous avez déjà toutes les ressources brutes.',
    // Bulk mode
    modeGroup: 'Mode',
    modeSingle: 'Chaîne simple',
    modeBulk: 'Raffinage en lot',
    bulkStockTitle: 'Stock brut',
    clearStock: 'Vider le stock',
    bulkNote:
      "Indiquez tout ce que vous avez récolté — ressources enchantées comprises. Chaque type et chaque grade monte jusqu'au plus haut niveau possédé ; les roches de pierre de tout grade alimentent les blocs simples.",
    bulkEmptyTitle: 'Aucun stock saisi',
    bulkEmptyText:
      "Renseignez les ressources brutes que vous possédez — l'outil planifiera la montée au niveau maximal pour chaque type et chaque grade.",
    bulkPlanTitle: 'Production prévue',
    craftMaxAll: 'Max : tous les niveaux',
    craftMaxAllHint: "Raffine tout le stock du niveau le plus haut vers le bas — chaque niveau fabrique son maximum et le surplus descend d'un niveau. La liste Manquant indique ce qu'il reste à récolter pour tout utiliser.",
    craftMaxAllNote: "Chaque niveau fabrique son maximum du plus haut vers le bas ; la liste Manquant indique ce que vous devez encore récolter pour utiliser tout votre stock à chaque niveau.",
    craftMaxAllSummary: 'Production raffinée conservée à chaque niveau une fois tout le stock raffiné.',
    ariaOwned: 'Combien de {name} avez-vous déjà',
    // Screenshot import
    importShot: 'Importer une capture',
    importHint:
      "Remplir la grille à partir d'une image de votre coffre — les piles de ressources reconnues sont ajoutées aux valeurs déjà présentes.",
    importTitle: 'Import de capture',
    importStageReading: 'Lecture de la capture…',
    importStageGrid: "Recherche de la grille d'objets…",
    importStageMatch: 'Identification des ressources…',
    importStageNumbers: 'Lecture des quantités…',
    importSummary: '{count} piles reconnues — elles seront ajoutées à votre stock actuel.',
    importApply: 'Ajouter au stock',
    importCancel: 'Abandonner',
    importClose: 'Fermer',
    importErrGrid: "Impossible de trouver la grille d'objets — essayez une capture montrant clairement les emplacements du coffre.",
    importErrNone: 'Aucune pile de ressources reconnue sur cette image.',
    importErrGeneric: 'Impossible de lire cette image — essayez une capture pleine taille du coffre.',
    // Flip tool
    docTitleFlip: 'Albion Tools · Flips Black Market',
    docDescriptionFlip:
      "Outil Albion Online gratuit : comparez les prix de votre ville au Black Market et obtenez la liste des objets à acheter sur place pour les revendre avec un bénéfice, taxe de vente déduite.",
    navLinkFlip: 'Flip',
    titleFlip: 'Flips Black Market',
    ledeFlip:
      "Comparez les prix en direct de votre ville au Black Market et obtenez la liste des objets à acheter ici pour les revendre instantanément — taxe de vente déjà déduite.",
    loading: 'Chargement…',
    flipServer: 'Serveur',
    serverWest: 'Ouest',
    serverEast: 'Est',
    serverEurope: 'Europe',
    flipCity: 'Votre ville',
    flipTaxLabel: 'Taxe de vente',
    taxPremium: 'Premium · 4 %',
    taxNormal: 'Sans Premium · 8 %',
    flipScan: 'Scanner les prix',
    flipScanning: 'Analyse… {done}/{total}',
    flipCategories: 'Catégories',
    cat_weapons: 'Armes',
    cat_armor: 'Armure',
    cat_offhands: 'Armes secondaires',
    cat_capes: 'Capes',
    cat_bags: 'Sacs',
    cat_tools: 'Outils de récolte',
    flipNote:
      'Bénéfice = prix d’achat au Black Market × (1 − {tax}) − prix de vente à {city}. {count} objets analysés.',
    flipProgress: 'Analyse du lot {done} sur {total}…',
    flipErrorTitle: 'Échec de l’analyse',
    flipErrorText: "Impossible de joindre l’API des prix — vérifiez votre connexion et réessayez.",
    flipEmptyTitle: 'Aucune analyse pour l’instant',
    flipEmptyText:
      'Choisissez votre ville et les catégories à vérifier, puis cliquez sur « Scanner les prix » — nous comparerons {count} objets pour vous.',
    flipNoneTitle: 'Aucun flip rentable pour l’instant',
    flipNoneText:
      'Rien dans les catégories sélectionnées ne peut être acheté à {city} puis vendu au Black Market avec un bénéfice. Essayez d’autres catégories ou revenez plus tard.',
    flipResults: 'Flips rentables',
    flipCount: '{count} transactions',
    flipRule:
      'Un objet de meilleure qualité peut remplir une commande de qualité inférieure — chaque achat est associé à la meilleure commande disponible.',
    flipLegBuy: 'Achat',
    flipLegSell: 'Vente',
    flipBlackMarket: 'Black Market',
    flipUpdated: 'mis à jour {ago}',
    ago_now: 'à l’instant',
    ago_min: 'il y a {n} min',
    ago_h: 'il y a {n} h',
    ago_d: 'il y a {n} j',
    flipTaxLine: 'Taxe sur la vente −{tax}',
    q1: 'Normale',
    q2: 'Bonne',
    q3: 'Remarquable',
    q4: 'Excellente',
    q5: 'Chef-d’œuvre',
  },
}

function initialLang() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'en' || stored === 'fr') return stored
  } catch {
    // storage unavailable — fall through to browser language
  }
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('fr')
    ? 'fr'
    : 'en'
}

const I18nContext = createContext(null)

export function I18nProvider({ children }) {
  const [lang, setLang] = useState(initialLang)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, lang)
    } catch {
      // storage unavailable — language still applies for this session
    }
    document.documentElement.lang = lang
    // <title> and the meta description are route-specific and set in App.jsx.
  }, [lang])

  const value = useMemo(() => {
    const t = (key, vars) => {
      let s = STRINGS[lang][key] ?? STRINGS.en[key] ?? key
      if (vars) {
        for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v)
      }
      return s
    }
    return {
      lang,
      setLang,
      t,
      /** Official item name in the current language, tier included. */
      resourceName: (id) => resourceName(id, lang),
      /** Official item name without the tier prefix. */
      baseName: (id) => baseName(id, lang),
    }
  }, [lang])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n() {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n must be used inside <I18nProvider>')
  return ctx
}
