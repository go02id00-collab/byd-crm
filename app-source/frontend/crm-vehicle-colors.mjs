const colors={
 "DOLPHIN": {
  "DOLPHIN": {
   "샌드 화이트": [
    "블랙 앤 그레이"
   ],
   "스키 화이트": [
    "블랙 앤 그레이"
   ]
  },
  "DOLPHIN Active": {
   "샌드 화이트": [
    "블랙 앤 그레이"
   ],
   "스키 화이트": [
    "블랙 앤 그레이"
   ],
   "스키 화이트 + 타임 그레이": [
    "블랙 앤 그레이"
   ],
   "아틀란티스 그레이 + 코스모스 블랙": [
    "블랙 앤 그레이"
   ]
  }
 },
 "ATTO 3": {
  "ATTO 3 Plus": {
   "Time Grey": [
    "Grey",
    "Beige + Brown"
   ],
   "Atlantis Grey": [
    "Grey",
    "Beige + Brown"
   ],
   "Parkour Red": [
    "Grey",
    "Beige + Brown"
   ],
   "Athene Blue": [
    "Grey",
    "Beige + Brown"
   ],
   "Ski White": [
    "Grey",
    "Beige + Brown"
   ],
   "Cosmos Black": [
    "Grey",
    "Beige + Brown"
   ]
  }
 },
 "SEAL": {
  "SEAL": {
   "아틀란티스 그레이": [
    "Thaumas Black"
   ],
   "오로라 화이트": [
    "Thaumas Black"
   ],
   "코스모스 블랙": [
    "Thaumas Black"
   ],
   "샤크 그레이": [
    "Thaumas Black"
   ]
  },
  "SEAL Plus": {
   "아틀란티스 그레이": [
    "Thaumas Black"
   ],
   "오로라 화이트": [
    "Thaumas Black"
   ],
   "코스모스 블랙": [
    "Thaumas Black"
   ],
   "샤크 그레이": [
    "Thaumas Black"
   ]
  },
  "SEAL Dynamic AWD": {
   "아틀란티스 그레이": [
    "Thaumas Black"
   ],
   "오로라 화이트": [
    "Thaumas Black"
   ],
   "코스모스 블랙": [
    "Thaumas Black"
   ],
   "샤크 그레이": [
    "Thaumas Black"
   ]
  }
 },
 "SEALION 7": {
  "SEALION 7": {
   "샤크 그레이": [
    "Thaumas Black",
    "Tahiti Blue"
   ],
   "아틀란티스 그레이": [
    "Thaumas Black",
    "Tahiti Blue"
   ],
   "오로라 화이트": [
    "Thaumas Black",
    "Tahiti Blue"
   ],
   "코스모스 블랙": [
    "Thaumas Black",
    "Tahiti Blue"
   ]
  },
  "SEALION 7 Plus": {
   "샤크 그레이": [
    "Thaumas Black",
    "Tahiti Blue"
   ],
   "아틀란티스 그레이": [
    "Thaumas Black",
    "Tahiti Blue"
   ],
   "오로라 화이트": [
    "Thaumas Black",
    "Tahiti Blue"
   ],
   "코스모스 블랙": [
    "Thaumas Black",
    "Tahiti Blue"
   ]
  },
  "SEALION 7 Dynamic AWD": {
   "샤크 그레이": [
    "Thaumas Black",
    "Tahiti Blue"
   ],
   "아틀란티스 그레이": [
    "Thaumas Black",
    "Tahiti Blue"
   ],
   "오로라 화이트": [
    "Thaumas Black",
    "Tahiti Blue"
   ],
   "코스모스 블랙": [
    "Thaumas Black",
    "Tahiti Blue"
   ]
  }
 },
 "SEALION 6 DM-i": {
  "SEALION 6 DM-i": {
   "Time Grey": [
    "Black + Brown",
    "Black Interior"
   ],
   "Stone Grey": [
    "Black + Brown",
    "Black Interior"
   ],
   "Aurora White": [
    "Black + Brown",
    "Black Interior"
   ],
   "Cosmos Black": [
    "Black + Brown",
    "Black Interior"
   ]
  },
  "SEALION 6 AWD": {
   "Time Grey": [
    "Black + Brown",
    "Black Interior"
   ],
   "Stone Grey": [
    "Black + Brown",
    "Black Interior"
   ],
   "Aurora White": [
    "Black + Brown",
    "Black Interior"
   ],
   "Cosmos Black": [
    "Black + Brown",
    "Black Interior"
   ]
  }
 }
};
export function exteriorCombinations(model,trim){
 const trims=Object.hasOwn(colors,model)?colors[model]:null;
 if(!trims)return {};
 if(trim)return Object.hasOwn(trims,trim)?trims[trim]:{};
 const available=Object.values(trims);
 return available.length===1?available[0]:{};
}
export function interiorOptions(combinations,exterior){
 return exterior?(Object.hasOwn(combinations,exterior)?combinations[exterior]:[]):[...new Set(Object.values(combinations).flat())];
}
