// A place on the map: a camp, village, town or city, with everything the simulation remembers about it.
// The fields are written out one by one, unset ones as undefined, because that lets the engine lay a
// place out as a compact record. Built up field by field, an object this big becomes a lookup table,
// and every person reads their home place many times a tick. A field missing here still works, it is
// only slower; one that is no longer needed is set to undefined, never removed with `delete`.
class Place {
  constructor(t) {
    this.id = t.id; this.name = t.name; this.x = t.x; this.y = t.y; this.food = t.food; this.wood = t.wood; this.fields = t.fields;
    this.clan = t.clan; this.parent = t.parent; this.founded = t.founded; this.pop = t.pop; this.peak = t.peak; this.homeless = t.homeless;
    this.homes = t.homes; this.tierName = t.tierName; this.grain = t.grain; this.granary = t.granary; this.rot = t.rot; this.mk = t.mk;
    this.dietToday = t.dietToday; this.us = t.us; this.link = t.link; this.herd = t.herd; this.care = t.care; this.herdBy = t.herdBy;
    this.herdCare = t.herdCare; this.tools = t.tools; this.used = t.used; this.short = t.short; this.rotDay = t.rotDay; this.favour = t.favour;
    this.favourToday = t.favourToday; this.ration = t.ration; this.rationToday = t.rationToday; this.lent = t.lent; this.lentToday = t.lentToday;
    this.made = t.made; this.use = t.use; this.imp = t.imp; this.exp = t.exp; this.im = t.im; this.ex = t.ex; this.price = t.price;
    this.luxMet = t.luxMet; this.eliteN = t.eliteN; this.prosperity = t.prosperity; this.wealth = t.wealth; this.orders = t.orders;
    this.henge = t.henge; this.barrow = t.barrow; this.castle = t.castle; this.cathedral = t.cathedral; this.monk = t.monk; this.uni = t.uni;
    this.guild = t.guild; this.worn = t.worn; this.groundDay = t.groundDay; this.groundToday = t.groundToday; this.milled = t.milled;
    this.milledDay = t.milledDay; this.sheaves = t.sheaves; this.aleDay = t.aleDay; this.diet = t.diet; this.poorDiet = t.poorDiet;
    this.unrest = t.unrest; this.why = t.why; this.duesIn = t.duesIn; this.duesOut = t.duesOut; this.soldTown = t.soldTown; this.duesTo = t.duesTo;
    this.cap = t.cap; this.pietyAim = t.pietyAim; this.holyFame = t.holyFame; this.fs = t.fs; this.clothes = t.clothes; this.lanes = t.lanes;
    this.gameShare = t.gameShare; this.woods = t.woods; this.salty = t.salty; this.smelt = t.smelt; this.smeltToday = t.smeltToday;
    this.coldForge = t.coldForge; this.armsWant = t.armsWant; this.arms = t.arms; this.armsMadeDay = t.armsMadeDay; this.armsMade = t.armsMade;
    this.smeltedDay = t.smeltedDay; this.smelted = t.smelted; this.spunDay = t.spunDay; this.spun = t.spun; this.wovenDay = t.wovenDay;
    this.woven = t.woven; this.fibre = t.fibre; this.yarn = t.yarn; this.lodes = t.lodes; this.lodeTold = t.lodeTold; this.saltSrc = t.saltSrc;
    this.saltWant = t.saltWant; this.horseWant = t.horseWant; this.caravans = t.caravans; this.tinWant = t.tinWant; this.bronzeOk = t.bronzeOk;
    this.faithClash = t.faithClash; this.chopD = t.chopD; this.noFish = t.noFish; this.pilLast = t.pilLast; this.pilOut = t.pilOut;
    this.deadYear = t.deadYear; this.popYear = t.popYear; this.hides = t.hides; this.mems = t.mems; this.chest = t.chest; this.pots = t.pots;
    this.salt = t.salt; this.salted = t.salted; this.claim = t.claim; this.sale = t.sale; this.gateAlms = t.gateAlms; this.sold = t.sold;
    this.takings = t.takings; this.alms = t.alms; this.unpaid = t.unpaid; this.almsToday = t.almsToday; this.unpaidToday = t.unpaidToday;
    this.pubPay = t.pubPay; this.poorRelief = t.poorRelief; this.feast = t.feast; this.landShared = t.landShared; this.rent = t.rent;
    this.tenancy = t.tenancy; this.harv = t.harv; this.ten = t.ten; this.tenToday = t.tenToday; this.harvToday = t.harvToday;
    this.rentToday = t.rentToday; this.wolves = t.wolves; this.herdBan = t.herdBan; this.pp = t.pp; this.mended = t.mended; this.reaped = t.reaped;
    this.shed = t.shed; this.soilLost = t.soilLost; this.weedLost = t.weedLost; this.midWealth = t.midWealth; this.reapedLast = t.reapedLast;
    this.shedLast = t.shedLast; this.ale = t.ale; this.shedWhy = t.shedWhy; this.reapWhy = t.reapWhy; this.reapCall = t.reapCall;
    this.feastLen = t.feastLen; this.feastUntil = t.feastUntil; this.pasture = t.pasture; this.flockLoss = t.flockLoss; this.wolfKills = t.wolfKills;
    this.fallowTold = t.fallowTold; this.folkMix = t.folkMix; this.folkMain = t.folkMain; this.foreign = t.foreign; this.unfree = t.unfree;
    this.wont = t.wont; this.grief = t.grief; this.herdHunt = t.herdHunt; this.outbreak = t.outbreak; this.herdLoss = t.herdLoss;
    this.immuneTo = t.immuneTo; this.summerAt = t.summerAt; this.summer = t.summer; this.upTold = t.upTold; this.ties = t.ties;
    this.keeper = t.keeper; this.floods = t.floods; this.graze = t.graze; this.beasts = t.beasts; this.burned = t.burned;
    this.killedYear = t.killedYear; this.starved = t.starved; this.hayFed = t.hayFed; this.killedLast = t.killedLast; this.feastTold = t.feastTold;
    this.left = t.left; this.starvedAt = t.starvedAt; this.feastFat = t.feastFat; this.feastFrom = t.feastFrom; this.feastName = t.feastName;
    this.feastSeason = t.feastSeason; this.trips = t.trips; this.firstTrip = t.firstTrip; this.wholeToday = t.wholeToday; this.road = t.road;
    this.pastureAt = t.pastureAt; this.abroad = t.abroad; this.rebound = t.rebound; this.jus = t.jus; this.order = t.order; this.styled = t.styled;
    this.fishLow = t.fishLow; this.shedTold = t.shedTold; this.planStyle = t.planStyle; this.fieldsMoved = t.fieldsMoved; this.streets = t.streets;
    this.herdIll = t.herdIll; this.herdSafe = t.herdSafe; this.herdDead = t.herdDead; this.dye = t.dye; this.replanned = t.replanned;
    this.bareTold = t.bareTold; this.grumbleAt = t.grumbleAt; this.finery = t.finery; this.dreadAt = t.dreadAt; this.hay = t.hay;
    this.locusts = t.locusts; this.fewHands = t.fewHands; this.soilThin = t.soilThin; this.saltLost = t.saltLost; this.saltTold = t.saltTold;
    this.folkTold = t.folkTold; this.wolfLogged = t.wolfLogged; this.raided = t.raided; this.handsTold = t.handsTold; this.robbed = t.robbed;
    this.barley = t.barley; this.drawn = t.drawn; this.hutWait = t.hutWait; this.wildfire = t.wildfire; this.herdLogged = t.herdLogged;
    this.riotAt = t.riotAt; this.riots = t.riots; this.cowed = t.cowed; this.ills = t.ills; this.gatesUntil = t.gatesUntil; this.bounty = t.bounty;
    this.stolen = t.stolen; this.ore = t.ore; this.hungry = t.hungry; this.conquered = t.conquered; this.clashAt = t.clashAt;
    this.duesHow = t.duesHow; this.duesFirst = t.duesFirst; this.servants = t.servants; this.landSold = t.landSold; this.bridges = t.bridges;
    this.needFire = t.needFire; this.stone = t.stone; this.nomad = t.nomad; this.lastMove = t.lastMove; this.trail = t.trail;
    this.settledPop = t.settledPop; this.tradeTown = t.tradeTown; this.linkSince = t.linkSince; this.templeYear = t.templeYear; this.amber = t.amber;
    this.landSaleTold = t.landSaleTold; this.beds = t.beds; this.quake = t.quake; this.farWoodTold = t.farWoodTold; this.fledAt = t.fledAt;
    this.refugees = t.refugees; this.refugeesAt = t.refugeesAt; this.refugeesFrom = t.refugeesFrom; this.holder = t.holder;
    this.lordSince = t.lordSince; this.estateFields = t.estateFields; this.defiant = t.defiant; this.freeLord = t.freeLord; this.metal = t.metal;
    this.clamp = t.clamp; this.triedAt = t.triedAt; this.templeTold = t.templeTold; this.stoneWant = t.stoneWant; this.foraged = t.foraged;
    this.keeperTold = t.keeperTold; this.storm = t.storm; this.deserted = t.deserted; this.bondTold = t.bondTold; this.landLordTold = t.landLordTold;
    this.servantsTold = t.servantsTold; this.sheepRun = t.sheepRun; this.sheepTold = t.sheepTold; this.defiantAt = t.defiantAt;
    this.ferries = t.ferries; this.endemic = t.endemic; this.waveAt = t.waveAt; this.martyrAt = t.martyrAt; this.packLogged = t.packLogged;
    this.blaze = t.blaze; this.wallR = t.wallR; this.wallDone = t.wallDone; this.endemicDead = t.endemicDead; this.coldTold = t.coldTold;
    this.tin = t.tin; this.bronzeAt = t.bronzeAt; this.pardonAt = t.pardonAt;
    this.landCap = t.landCap; this.bread = t.bread;
    this.craftWant = t.craftWant; this.guilds = t.guilds; this.tellers = t.tellers; this.lessons = t.lessons; this.kids = t.kids;
    this.canals = t.canals; this.dam = t.dam; this.aqua = t.aqua; this.dryFields = t.dryFields; this.lowAt = t.lowAt;
    this.canalTold = t.canalTold; this.canalTried = t.canalTried; this.siltTold = t.siltTold; this.aquaTried = t.aquaTried;
    this.waterFeud = t.waterFeud; this.wellDry = t.wellDry; this.wellAsked = t.wellAsked;
    for (const k in t) if (!(k in this)) this[k] = t[k];
  }
}
module.exports = Place;
